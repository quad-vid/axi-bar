import { describe, expect, it, vi } from 'vitest';
import { minimal } from '../sdk/manifest.fixtures';
import type { Manifest } from '../sdk/types';
import {
  applyDisabled,
  importEntry,
  loadRegistry,
  type RegistryDeps,
  type RegistryEntry,
} from './registry';

const BASE = '../modules/';

/** Manifest of kind `ui` with the given id and optional extras. */
function mf(id: string, extra: Partial<Manifest> = {}): Manifest {
  return { ...minimal('ui', id), ...extra };
}

interface Harness {
  deps: RegistryDeps;
  fetchJson: ReturnType<typeof vi.fn<(url: string) => Promise<unknown>>>;
  importModule: ReturnType<typeof vi.fn<(url: string) => Promise<unknown>>>;
  log: {
    info: ReturnType<typeof vi.fn>;
    warn: ReturnType<typeof vi.fn>;
    error: ReturnType<typeof vi.fn>;
  };
}

/** Fake file server: `files` maps URL → JSON value; an `Error` value makes the fetch fail. */
function harness(files: Record<string, unknown>, extra: Partial<RegistryDeps> = {}): Harness {
  const fetchJson = vi.fn((url: string): Promise<unknown> => {
    if (!(url in files)) return Promise.reject(new Error(`404 ${url}`));
    const value = files[url];
    return value instanceof Error ? Promise.reject(value) : Promise.resolve(value);
  });
  const importModule = vi.fn((): Promise<unknown> => Promise.resolve({ mount: vi.fn() }));
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  return { deps: { fetchJson, importModule, log, ...extra }, fetchJson, importModule, log };
}

/** Builds a harness serving `modules.json` for `ids` and a manifest for each `[folder, manifest]`. */
function serve(
  ids: unknown[],
  manifests: Record<string, unknown>,
  extra: Partial<RegistryDeps> = {},
): Harness {
  const files: Record<string, unknown> = { [`${BASE}modules.json`]: { modules: ids } };
  for (const [folder, manifest] of Object.entries(manifests)) {
    files[`${BASE}${folder}/manifest.json`] = manifest;
  }
  return harness(files, extra);
}

const byId = (entries: RegistryEntry[], id: string): RegistryEntry => {
  const entry = entries.find((e) => e.id === id);
  if (!entry) throw new Error(`no entry ${id}`);
  return entry;
};
const ids = (entries: RegistryEntry[]) => entries.map((e) => e.id);

describe('loadRegistry: loading', () => {
  it('loads valid modules as resolved, with manifest and baseUrl, in index order', async () => {
    const h = serve(['clock', 'gpu'], { clock: mf('clock'), gpu: mf('gpu') });
    const entries = await loadRegistry(h.deps);
    expect(entries).toEqual([
      { id: 'clock', manifest: mf('clock'), status: 'resolved', baseUrl: `${BASE}clock/` },
      { id: 'gpu', manifest: mf('gpu'), status: 'resolved', baseUrl: `${BASE}gpu/` },
    ]);
  });

  it('honours a custom modulesUrl (with or without trailing slash)', async () => {
    const files = {
      'https://h/m/modules.json': { modules: ['clock'] },
      'https://h/m/clock/manifest.json': mf('clock'),
    };
    for (const modulesUrl of ['https://h/m', 'https://h/m/']) {
      const entries = await loadRegistry(harness(files, { modulesUrl }).deps);
      expect(entries[0]).toMatchObject({ status: 'resolved', baseUrl: 'https://h/m/clock/' });
    }
  });

  it('does not import ui modules (the module host does that)', async () => {
    const h = serve(['clock'], { clock: mf('clock') });
    await loadRegistry(h.deps);
    expect(h.importModule).not.toHaveBeenCalled();
  });

  it('returns an empty list and logs when modules.json cannot be fetched', async () => {
    const h = harness({ [`${BASE}modules.json`]: new Error('boom') });
    expect(await loadRegistry(h.deps)).toEqual([]);
    expect(h.log.error).toHaveBeenCalledWith(expect.stringContaining('modules.json'));
  });

  it('returns an empty list and logs when modules.json has the wrong shape', async () => {
    const h = harness({ [`${BASE}modules.json`]: { modules: 'clock' } });
    expect(await loadRegistry(h.deps)).toEqual([]);
    expect(h.log.error).toHaveBeenCalledWith(expect.stringContaining('modules: must be an array'));
  });

  it('returns an empty list for an empty index', async () => {
    expect(await loadRegistry(serve([], {}).deps)).toEqual([]);
  });

  it('rejects an index entry that is not a valid id, without fetching it', async () => {
    const h = serve(['Bad Id', 'ok'], { ok: mf('ok') });
    // The index is partially valid: an invalid element must not hide the valid ones.
    const entries = await loadRegistry(h.deps);
    expect(byId(entries, 'ok').status).toBe('resolved');
    expect(byId(entries, 'Bad Id')).toMatchObject({ status: 'rejected' });
    expect(byId(entries, 'Bad Id').reason).toContain('modules[0]');
    expect(h.fetchJson).not.toHaveBeenCalledWith(expect.stringContaining('Bad Id'));
  });

  it('skips non-string index items with a warning', async () => {
    const h = serve([42, 'ok'], { ok: mf('ok') });
    const entries = await loadRegistry(h.deps);
    expect(ids(entries)).toEqual(['ok']);
    expect(h.log.warn).toHaveBeenCalledWith(expect.stringContaining('modules[0]'));
  });

  it('survives an index that is not an object', async () => {
    const h = harness({ [`${BASE}modules.json`]: null });
    expect(await loadRegistry(h.deps)).toEqual([]);
  });
});

describe('loadRegistry: isolation of bad modules', () => {
  it('rejects a module whose manifest fetch fails and keeps the others', async () => {
    const h = serve(['a-mod', 'b-mod'], { 'b-mod': mf('b-mod') });
    const entries = await loadRegistry(h.deps);
    expect(byId(entries, 'a-mod')).toMatchObject({ status: 'rejected', baseUrl: `${BASE}a-mod/` });
    expect(byId(entries, 'a-mod').reason).toContain('could not load manifest.json');
    expect(byId(entries, 'a-mod').reason).toContain('404');
    expect(byId(entries, 'b-mod').status).toBe('resolved');
  });

  it('handles a fetchJson that throws synchronously', async () => {
    const h = serve(['a-mod'], {});
    h.fetchJson.mockImplementation((url: string) => {
      if (url.endsWith('modules.json')) return Promise.resolve({ modules: ['a-mod'] });
      throw new Error('sync failure');
    });
    const entries = await loadRegistry(h.deps);
    expect(entries[0]?.reason).toContain('sync failure');
  });

  it('describes non-Error failures', async () => {
    const h = serve(['a-mod'], {});
    h.fetchJson.mockImplementation((url: string) =>
      url.endsWith('modules.json')
        ? Promise.resolve({ modules: ['a-mod'] })
        : // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
          Promise.reject('plain string'),
    );
    const entries = await loadRegistry(h.deps);
    expect(entries[0]?.reason).toContain('plain string');
  });

  it('rejects an invalid manifest with every error and its JSON path', async () => {
    const bad = { ...mf('a-mod'), priority: 500, slot: 'nope' };
    const h = serve(['a-mod', 'b-mod'], { 'a-mod': bad, 'b-mod': mf('b-mod') });
    const entries = await loadRegistry(h.deps);
    const entry = byId(entries, 'a-mod');
    expect(entry.status).toBe('rejected');
    expect(entry.manifest).toBeUndefined();
    expect(entry.reason).toContain('invalid manifest');
    expect(entry.reason).toContain('priority: must be <= 100');
    expect(entry.reason).toContain('slot: must be one of');
    expect(byId(entries, 'b-mod').status).toBe('resolved');
    expect(h.log.warn).toHaveBeenCalledWith(expect.stringContaining('a-mod'));
  });

  it('rejects a manifest that is not JSON-object shaped', async () => {
    const entries = await loadRegistry(serve(['a-mod'], { 'a-mod': 'nope' }).deps);
    expect(entries[0]).toMatchObject({ status: 'rejected' });
    expect(entries[0]?.reason).toContain('manifest: must be an object');
  });

  it('rejects a manifest whose id differs from its folder name', async () => {
    const entries = await loadRegistry(serve(['a-mod'], { 'a-mod': mf('other') }).deps);
    expect(entries[0]).toMatchObject({ id: 'a-mod', status: 'rejected' });
    expect(entries[0]?.reason).toBe('manifest id "other" does not match folder "a-mod"');
  });

  it('rejects an unsupported apiVersion with the supported one in the reason', async () => {
    const entries = await loadRegistry(
      serve(['a-mod'], { 'a-mod': { ...mf('a-mod'), apiVersion: 2 } }).deps,
    );
    expect(entries[0]).toMatchObject({ status: 'rejected' });
    expect(entries[0]?.reason).toBe('unsupported apiVersion 2 (this core supports 1)');
    expect(entries[0]?.manifest).toBeDefined();
  });

  it('rejects the second of two duplicate ids and keeps the first', async () => {
    const h = serve(['a-mod', 'b-mod', 'a-mod'], { 'a-mod': mf('a-mod'), 'b-mod': mf('b-mod') });
    const entries = await loadRegistry(h.deps);
    expect(
      entries
        .filter((e) => e.id === 'a-mod')
        .map((e) => e.status)
        .sort(),
    ).toEqual(['rejected', 'resolved']);
    const dup = entries.find((e) => e.id === 'a-mod' && e.status === 'rejected');
    expect(dup?.reason).toContain('duplicate');
    expect(h.fetchJson).toHaveBeenCalledTimes(3); // index + two manifests; the duplicate is not fetched
  });
});

describe('loadRegistry: disabled modules', () => {
  it('marks disabled modules with status disabled but keeps their manifest', async () => {
    const h = serve(
      ['a-mod', 'b-mod'],
      { 'a-mod': mf('a-mod'), 'b-mod': mf('b-mod') },
      {
        isEnabled: (id) => id !== 'a-mod',
      },
    );
    const entries = await loadRegistry(h.deps);
    expect(byId(entries, 'a-mod')).toMatchObject({ status: 'disabled', manifest: mf('a-mod') });
    expect(byId(entries, 'b-mod').status).toBe('resolved');
  });

  it('treats every module as enabled when isEnabled is not injected', async () => {
    const entries = await loadRegistry(serve(['a-mod'], { 'a-mod': mf('a-mod') }).deps);
    expect(entries[0]?.status).toBe('resolved');
  });

  it('still rejects a disabled module whose manifest is invalid', async () => {
    const h = serve(['a-mod'], { 'a-mod': { id: 'a-mod' } }, { isEnabled: () => false });
    const entries = await loadRegistry(h.deps);
    expect(entries[0]?.status).toBe('rejected');
  });

  it('rejects a module that depends on a disabled one', async () => {
    const h = serve(
      ['a-mod', 'b-mod'],
      { 'a-mod': mf('a-mod', { depends: ['b-mod'] }), 'b-mod': mf('b-mod') },
      { isEnabled: (id) => id !== 'b-mod' },
    );
    const entries = await loadRegistry(h.deps);
    expect(byId(entries, 'a-mod').status).toBe('rejected');
    expect(byId(entries, 'a-mod').reason).toBe('dependency "b-mod" is disabled');
    expect(byId(entries, 'b-mod').status).toBe('disabled');
  });

  it('does not resolve dependencies of a disabled module', async () => {
    const h = serve(
      ['a-mod'],
      { 'a-mod': mf('a-mod', { depends: ['ghost'] }) },
      {
        isEnabled: () => false,
      },
    );
    expect((await loadRegistry(h.deps))[0]?.status).toBe('disabled');
  });
});

describe('loadRegistry: depends', () => {
  const dep = (id: string, depends: string[]) => mf(id, { depends });

  it('orders dependencies before their dependents', async () => {
    const h = serve(['app', 'lib'], { app: dep('app', ['lib']), lib: mf('lib') });
    expect(ids(await loadRegistry(h.deps))).toEqual(['lib', 'app']);
  });

  it('orders a diamond topologically and keeps index order otherwise', async () => {
    const h = serve(['top', 'left', 'right', 'base', 'solo'], {
      top: dep('top', ['left', 'right']),
      left: dep('left', ['base']),
      right: dep('right', ['base']),
      base: mf('base'),
      solo: mf('solo'),
    });
    const order = ids(await loadRegistry(h.deps));
    expect(order.indexOf('base')).toBeLessThan(order.indexOf('left'));
    expect(order.indexOf('base')).toBeLessThan(order.indexOf('right'));
    expect(order.indexOf('left')).toBeLessThan(order.indexOf('top'));
    expect(order.indexOf('right')).toBeLessThan(order.indexOf('top'));
    expect(order).toEqual(['base', 'left', 'right', 'top', 'solo']);
  });

  it('rejects a module with a missing dependency', async () => {
    const h = serve(['a-mod', 'b-mod'], { 'a-mod': dep('a-mod', ['ghost']), 'b-mod': mf('b-mod') });
    const entries = await loadRegistry(h.deps);
    expect(byId(entries, 'a-mod')).toMatchObject({
      status: 'rejected',
      reason: 'missing dependency "ghost"',
    });
    expect(byId(entries, 'b-mod').status).toBe('resolved');
  });

  it('rejects a module whose dependency was rejected, transitively', async () => {
    const h = serve(['c-mod', 'b-mod', 'a-mod'], {
      'c-mod': dep('c-mod', ['b-mod']),
      'b-mod': dep('b-mod', ['a-mod']),
      'a-mod': { id: 'a-mod' }, // invalid
    });
    const entries = await loadRegistry(h.deps);
    expect(byId(entries, 'b-mod').reason).toBe('dependency "a-mod" was rejected');
    expect(byId(entries, 'c-mod').reason).toBe('dependency "b-mod" was rejected');
  });

  it('rejects every member of a two-module cycle, naming the cycle', async () => {
    const h = serve(['a-mod', 'b-mod', 'ok-mod'], {
      'a-mod': dep('a-mod', ['b-mod']),
      'b-mod': dep('b-mod', ['a-mod']),
      'ok-mod': mf('ok-mod'),
    });
    const entries = await loadRegistry(h.deps);
    for (const id of ['a-mod', 'b-mod']) {
      expect(byId(entries, id).status).toBe('rejected');
      expect(byId(entries, id).reason).toBe('dependency cycle: a-mod -> b-mod -> a-mod');
    }
    expect(byId(entries, 'ok-mod').status).toBe('resolved');
  });

  it('rejects a three-module cycle but not the module that merely depends on it', async () => {
    const h = serve(['a-mod', 'b-mod', 'c-mod', 'd-mod'], {
      'a-mod': dep('a-mod', ['b-mod']),
      'b-mod': dep('b-mod', ['c-mod']),
      'c-mod': dep('c-mod', ['a-mod']),
      'd-mod': dep('d-mod', ['a-mod']),
    });
    const entries = await loadRegistry(h.deps);
    for (const id of ['a-mod', 'b-mod', 'c-mod']) {
      expect(byId(entries, id).reason).toContain(
        'dependency cycle: a-mod -> b-mod -> c-mod -> a-mod',
      );
    }
    expect(byId(entries, 'd-mod')).toMatchObject({
      status: 'rejected',
      reason: 'dependency "a-mod" was rejected',
    });
  });

  it('rejects a module that depends on itself', async () => {
    const h = serve(['a-mod'], { 'a-mod': dep('a-mod', ['a-mod']) });
    const entries = await loadRegistry(h.deps);
    expect(entries[0]?.reason).toBe('dependency cycle: a-mod -> a-mod');
  });

  it('logs a warning for every rejection', async () => {
    const h = serve(['a-mod'], { 'a-mod': dep('a-mod', ['ghost']) });
    await loadRegistry(h.deps);
    expect(h.log.warn).toHaveBeenCalledWith(expect.stringContaining('a-mod'));
    expect(h.log.warn).toHaveBeenCalledWith(expect.stringContaining('missing dependency'));
  });

  it('puts rejected and disabled modules after the resolved ones, in index order', async () => {
    const h = serve(
      ['bad', 'off', 'good'],
      { bad: { id: 'bad' }, off: mf('off'), good: mf('good') },
      {
        isEnabled: (id) => id !== 'off',
      },
    );
    const entries = await loadRegistry(h.deps);
    expect(entries.map((e) => [e.id, e.status])).toEqual([
      ['good', 'resolved'],
      ['bad', 'rejected'],
      ['off', 'disabled'],
    ]);
  });
});

describe('importEntry', () => {
  const entryFor = (
    manifest: Manifest,
    status: RegistryEntry['status'] = 'resolved',
  ): RegistryEntry => ({
    id: manifest.id,
    manifest,
    status,
    baseUrl: `${BASE}${manifest.id}/`,
  });

  it('imports <baseUrl><entry> and returns the module when it exports mount', async () => {
    const mod = { mount: vi.fn() };
    const importModule = vi.fn(() => Promise.resolve(mod));
    const result = await importEntry(entryFor(mf('clock', { entry: 'index.js' })), {
      importModule,
    });
    expect(importModule).toHaveBeenCalledWith(`${BASE}clock/index.js`);
    expect(result).toBe(mod);
  });

  it('rejects a module without a mount function', async () => {
    const importModule = () => Promise.resolve({ mount: 'nope' });
    await expect(importEntry(entryFor(mf('clock')), { importModule })).rejects.toThrow(
      'module "clock": entry "index.js" must export a mount function',
    );
  });

  it('rejects a module that exports nothing', async () => {
    const importModule = () => Promise.resolve(null);
    await expect(importEntry(entryFor(mf('clock')), { importModule })).rejects.toThrow(
      'must export a mount function',
    );
  });

  it('wraps import failures with the module id and url', async () => {
    const importModule = () => Promise.reject(new Error('Failed to fetch'));
    await expect(importEntry(entryFor(mf('clock')), { importModule })).rejects.toThrow(
      `module "clock": cannot import ${BASE}clock/index.js: Failed to fetch`,
    );
  });

  it('describes non-Error import failures', async () => {
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    const importModule = () => Promise.reject('plain');
    await expect(importEntry(entryFor(mf('clock')), { importModule })).rejects.toThrow('plain');
  });

  it('refuses entries that are not resolved ui modules', async () => {
    const importModule = vi.fn(() => Promise.resolve({ mount: vi.fn() }));
    const script = entryFor(minimal('script', 'gpu'));
    await expect(importEntry(script, { importModule })).rejects.toThrow('kind "script"');
    await expect(importEntry(entryFor(mf('clock'), 'rejected'), { importModule })).rejects.toThrow(
      'status "rejected"',
    );
    await expect(
      importEntry({ id: 'x-mod', status: 'resolved', baseUrl: BASE }, { importModule }),
    ).rejects.toThrow('has no manifest');
    expect(importModule).not.toHaveBeenCalled();
  });
});

describe('applyDisabled', () => {
  const res = (id: string, depends: string[] = []): RegistryEntry => ({
    id,
    manifest: mf(id, { depends }),
    status: 'resolved',
    baseUrl: `${BASE}${id}/`,
  });

  it('disables a listed resolved module, keeping manifest and baseUrl, without reason', () => {
    const out = applyDisabled([res('a-mod'), res('b-mod')], ['a-mod']);
    expect(byId(out, 'a-mod')).toEqual({
      id: 'a-mod',
      manifest: mf('a-mod', { depends: [] }),
      status: 'disabled',
      baseUrl: `${BASE}a-mod/`,
    });
    expect(byId(out, 'b-mod').status).toBe('resolved');
  });

  it('accepts a Set', () => {
    expect(byId(applyDisabled([res('a-mod')], new Set(['a-mod'])), 'a-mod').status).toBe(
      'disabled',
    );
  });

  it('rejects a direct dependent of a disabled module', () => {
    const out = applyDisabled([res('b-mod'), res('a-mod', ['b-mod'])], ['b-mod']);
    expect(byId(out, 'a-mod')).toMatchObject({
      status: 'rejected',
      reason: 'dependency "b-mod" is disabled',
      manifest: mf('a-mod', { depends: ['b-mod'] }),
    });
  });

  it('rejects a transitive dependent with "was rejected" naming its direct dependency', () => {
    const out = applyDisabled([res('b-mod'), res('x', ['b-mod']), res('y', ['x'])], ['b-mod']);
    expect(byId(out, 'x').reason).toBe('dependency "b-mod" is disabled');
    expect(byId(out, 'y').status).toBe('rejected');
    expect(byId(out, 'y').reason).toBe('dependency "x" was rejected');
  });

  it('keeps unrelated modules resolved', () => {
    const out = applyDisabled([res('b-mod'), res('a-mod', ['b-mod']), res('free')], ['b-mod']);
    expect(byId(out, 'free').status).toBe('resolved');
  });

  it('leaves already rejected and disabled entries unchanged', () => {
    const bad: RegistryEntry = { id: 'bad', status: 'rejected', reason: 'nope', baseUrl: '' };
    const off: RegistryEntry = { ...res('off'), status: 'disabled' };
    const out = applyDisabled([res('a-mod'), bad, off], ['bad']);
    expect(byId(out, 'bad')).toBe(bad);
    expect(byId(out, 'off')).toBe(off);
  });

  it('rejects a dependent of an already rejected module', () => {
    const bad: RegistryEntry = { id: 'bad', status: 'rejected', reason: 'nope', baseUrl: '' };
    const out = applyDisabled([bad, res('a-mod', ['bad'])], []);
    expect(byId(out, 'a-mod').reason).toBe('dependency "bad" was rejected');
  });

  it('does not mutate its input', () => {
    const input = [res('b-mod'), res('a-mod', ['b-mod'])];
    const snapshot = structuredClone(input);
    applyDisabled(input, ['b-mod']);
    expect(input).toEqual(snapshot);
  });

  it('returns resolved first in their order, then the others in their original order', () => {
    const bad: RegistryEntry = { id: 'bad', status: 'rejected', reason: 'nope', baseUrl: '' };
    const input = [res('c-mod'), res('b-mod'), res('a-mod', ['b-mod']), bad, res('d-mod')];
    expect(ids(applyDisabled(input, ['b-mod']))).toEqual([
      'c-mod',
      'd-mod',
      'b-mod',
      'a-mod',
      'bad',
    ]);
  });
});
