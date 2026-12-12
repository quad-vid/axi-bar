import { describe, expect, it } from 'vitest';
import type { Manifest } from '../sdk/types';
import { CORE_DEFAULTS, moduleValues, normalizeDocument } from './document';

type M = Pick<Manifest, 'id' | 'version' | 'settings'>;

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  }
  return value;
}

const quota: M = {
  id: 'quota',
  version: '0.2.0',
  settings: {
    type: 'object',
    properties: {
      baseUrl: { type: 'string', default: 'http://127.0.0.1:8317' },
      refreshSeconds: { type: 'integer', minimum: 10, maximum: 600, default: 120 },
      ratio: { type: 'number', minimum: 0, maximum: 1, default: 0.5 },
      mode: { type: 'string', enum: ['a', 'b'], default: 'a' },
      enabled: { type: 'boolean', default: true },
      tags: { type: 'array', items: { type: 'string' }, default: [] },
      notify: {
        type: 'object',
        properties: {
          critical: { type: 'boolean', default: true },
          recovery: { type: 'boolean', default: false },
        },
      },
    },
  },
};

const clock: M = {
  id: 'clock',
  version: '1.0.0',
  settings: { type: 'object', properties: { hour12: { type: 'boolean', default: false } } },
};

const noSettings: M = { id: 'plain', version: '1.0.0' };

const quotaDefaults = {
  baseUrl: 'http://127.0.0.1:8317',
  refreshSeconds: 120,
  ratio: 0.5,
  mode: 'a',
  enabled: true,
  tags: [],
  notify: { critical: true, recovery: false },
};

const validCore = {
  theme: 'dark',
  height: 40,
  layout: { left: ['a'], center: ['b'], right: ['c'] },
  disabled: ['x'],
  sidebar: { width: 500, sections: { order: ['a'], hidden: ['b'], collapsed: ['c'] } },
  animations: 'interaction',
};

const docWith = (core: unknown, modules: unknown = {}): unknown => ({
  schemaVersion: 1,
  core,
  modules,
});

describe('CORE_DEFAULTS', () => {
  it('matches PRD §7.1 defaults', () => {
    expect(CORE_DEFAULTS).toEqual({
      theme: 'aurora',
      height: 32,
      layout: {},
      disabled: [],
      sidebar: { width: 400, sections: { order: [], hidden: [], collapsed: [] } },
      animations: 'interaction',
    });
  });
});

describe('normalizeDocument: whole document', () => {
  it.each([null, undefined, 42, 'text', [], true, {}, { schemaVersion: 2, core: {} }])(
    'falls back to a fresh document for %j',
    (raw) => {
      const r = normalizeDocument(raw, [quota]);
      expect(r.repaired).toBe(true);
      expect(r.doc.schemaVersion).toBe(1);
      expect(r.doc.core).toEqual(CORE_DEFAULTS);
      expect(moduleValues(r.doc, 'quota')).toEqual(quotaDefaults);
    },
  );

  it('keeps a valid document untouched and reports no repair or migration', () => {
    const raw = docWith(validCore, {
      quota: { _version: '0.2.0', ...quotaDefaults, refreshSeconds: 60 },
    });
    const r = normalizeDocument(deepFreeze(structuredClone(raw)), [quota]);
    expect(r.repaired).toBe(false);
    expect(r.migrated).toEqual([]);
    expect(r.doc.schemaVersion).toBe(1);
    expect(r.doc.core).toEqual(validCore);
    expect(moduleValues(r.doc, 'quota')).toEqual({ ...quotaDefaults, refreshSeconds: 60 });
  });

  it('never mutates its input', () => {
    const raw = deepFreeze(
      structuredClone(
        docWith(
          { ...validCore, height: 'x', bogus: 1, sidebar: { width: 9999 } },
          { quota: { _version: '0.1.0', refreshSeconds: 'no', gone: 1 }, orphan: { a: 1 } },
        ),
      ),
    );
    expect(() => normalizeDocument(raw, [quota, clock])).not.toThrow();
  });

  it('returns a document that does not alias the input', () => {
    const raw = structuredClone(docWith(validCore));
    const r = normalizeDocument(raw, []);
    r.doc.core.disabled.push('mutated');
    expect((raw as { core: { disabled: string[] } }).core.disabled).toEqual(['x']);
  });
});

describe('normalizeDocument: core', () => {
  it('fills missing core keys with defaults', () => {
    const r = normalizeDocument(docWith({ theme: 'dark' }), []);
    expect(r.doc.core).toEqual({ ...CORE_DEFAULTS, theme: 'dark' });
  });

  it('treats a missing or non-object core as defaults', () => {
    expect(normalizeDocument({ schemaVersion: 1 }, []).doc.core).toEqual(CORE_DEFAULTS);
    const r = normalizeDocument(docWith('nope'), []);
    expect(r.doc.core).toEqual(CORE_DEFAULTS);
    expect(r.repaired).toBe(true);
  });

  it('replaces wrongly typed values with defaults and marks repaired', () => {
    const r = normalizeDocument(
      docWith({ ...validCore, height: 'x', theme: 5, disabled: 'nope', animations: 1 }),
      [],
    );
    expect(r.repaired).toBe(true);
    expect(r.doc.core.height).toBe(32);
    expect(r.doc.core.theme).toBe('aurora');
    expect(r.doc.core.disabled).toEqual([]);
    expect(r.doc.core.animations).toBe('interaction');
    expect(r.doc.core.layout).toEqual(validCore.layout);
  });

  it('drops unknown core keys', () => {
    const r = normalizeDocument(docWith({ ...validCore, bogus: true }), []);
    expect(r.doc.core).not.toHaveProperty('bogus');
    expect(r.doc.core).toEqual(validCore);
  });

  it('clamps sidebar.width to 320–560 and defaults non-integers', () => {
    const width = (w: unknown): number =>
      normalizeDocument(docWith({ ...validCore, sidebar: { ...validCore.sidebar, width: w } }), [])
        .doc.core.sidebar.width;
    expect(width(100)).toBe(320);
    expect(width(9999)).toBe(560);
    expect(width(320)).toBe(320);
    expect(width(560)).toBe(560);
    expect(width(400.5)).toBe(400);
    expect(width('wide')).toBe(400);
    expect(width(undefined)).toBe(400);
  });

  it('keeps only strings, deduplicated, in sidebar sections lists', () => {
    const r = normalizeDocument(
      docWith({
        ...validCore,
        sidebar: {
          width: 400,
          sections: {
            order: ['a', 'b', 'a', 3, null],
            hidden: ['h', 'h'],
            collapsed: 'nope',
          },
        },
      }),
      [],
    );
    expect(r.doc.core.sidebar.sections).toEqual({
      order: ['a', 'b'],
      hidden: ['h'],
      collapsed: [],
    });
  });

  it('keeps only left|center|right string arrays in layout', () => {
    const r = normalizeDocument(
      docWith({
        ...validCore,
        layout: { left: ['a', 1, 'b'], center: 'x', right: ['c'], top: ['z'] },
      }),
      [],
    );
    expect(r.doc.core.layout).toEqual({ left: ['a', 'b'], right: ['c'] });
  });

  it('replaces a non-object layout with {}', () => {
    const r = normalizeDocument(docWith({ ...validCore, layout: [] }), []);
    expect(r.doc.core.layout).toEqual({});
    expect(r.repaired).toBe(true);
  });
});

describe('normalizeDocument: modules', () => {
  it('starts from schema defaults when the module has no stored entry', () => {
    const r = normalizeDocument(docWith(validCore), [quota]);
    expect(r.doc.modules.quota).toEqual({ _version: '0.2.0', ...quotaDefaults });
    expect(r.migrated).toEqual([]);
  });

  it('keeps stored values that match the schema', () => {
    const stored = {
      baseUrl: 'http://h',
      refreshSeconds: 30,
      ratio: 0.9,
      mode: 'b',
      enabled: false,
      tags: ['x', 'y'],
      notify: { critical: false, recovery: true },
    };
    const r = normalizeDocument(docWith(validCore, { quota: { _version: '0.2.0', ...stored } }), [
      quota,
    ]);
    expect(moduleValues(r.doc, 'quota')).toEqual(stored);
  });

  it('replaces values of the wrong JS type with defaults', () => {
    const r = normalizeDocument(
      docWith(validCore, {
        quota: {
          _version: '0.2.0',
          baseUrl: 5,
          refreshSeconds: '30',
          ratio: true,
          mode: 1,
          enabled: 'yes',
          tags: 'a',
        },
      }),
      [quota],
    );
    expect(moduleValues(r.doc, 'quota')).toEqual(quotaDefaults);
  });

  it('rejects arrays with non-string items and non-integers for integer props', () => {
    const r = normalizeDocument(
      docWith(validCore, { quota: { _version: '0.2.0', tags: ['a', 2], refreshSeconds: 30.5 } }),
      [quota],
    );
    const v = moduleValues(r.doc, 'quota');
    expect(v.tags).toEqual([]);
    expect(v.refreshSeconds).toBe(120);
  });

  it('falls back to the default for enum and range violations', () => {
    const v = (stored: Record<string, unknown>): Record<string, unknown> =>
      moduleValues(
        normalizeDocument(docWith(validCore, { quota: { _version: '0.2.0', ...stored } }), [quota])
          .doc,
        'quota',
      );
    expect(v({ mode: 'zzz' }).mode).toBe('a');
    expect(v({ refreshSeconds: 5 }).refreshSeconds).toBe(120);
    expect(v({ refreshSeconds: 601 }).refreshSeconds).toBe(120);
    expect(v({ refreshSeconds: 10 }).refreshSeconds).toBe(10);
    expect(v({ ratio: 1.5 }).ratio).toBe(0.5);
    expect(v({ ratio: 0.25 }).ratio).toBe(0.25);
  });

  it('recurses one level into object groups', () => {
    const r = normalizeDocument(
      docWith(validCore, {
        quota: {
          _version: '0.2.0',
          notify: { critical: false, recovery: 'x', bogus: 1 },
        },
      }),
      [quota],
    );
    expect(moduleValues(r.doc, 'quota').notify).toEqual({ critical: false, recovery: false });

    const r2 = normalizeDocument(docWith(validCore, { quota: { _version: '0.2.0', notify: 3 } }), [
      quota,
    ]);
    expect(moduleValues(r2.doc, 'quota').notify).toEqual({ critical: true, recovery: false });
  });

  it('drops keys that no longer exist in the schema', () => {
    const r = normalizeDocument(docWith(validCore, { quota: { _version: '0.2.0', gone: 1 } }), [
      quota,
    ]);
    expect(moduleValues(r.doc, 'quota')).not.toHaveProperty('gone');
  });

  it('stamps _version with the manifest version', () => {
    const r = normalizeDocument(docWith(validCore, { quota: { _version: '0.1.0' } }), [quota]);
    expect(r.doc.modules.quota?._version).toBe('0.2.0');
  });

  it('lists modules whose stored _version differs, in manifest order', () => {
    const r = normalizeDocument(
      docWith(validCore, {
        quota: { _version: '0.1.0', baseUrl: 'http://h' },
        clock: { _version: '0.9.0' },
      }),
      [clock, quota],
    );
    expect(r.migrated).toEqual(['clock', 'quota']);
    // new defaults applied, still-valid values kept
    expect(moduleValues(r.doc, 'quota').baseUrl).toBe('http://h');
    expect(moduleValues(r.doc, 'quota').refreshSeconds).toBe(120);
  });

  it('lists a module with stored values but no _version as migrated', () => {
    const r = normalizeDocument(docWith(validCore, { quota: { baseUrl: 'http://h' } }), [quota]);
    expect(r.migrated).toEqual(['quota']);
    expect(r.doc.modules.quota?._version).toBe('0.2.0');
  });

  it('does not list modules at their current version', () => {
    const r = normalizeDocument(
      docWith(validCore, { quota: { _version: '0.2.0' }, clock: { _version: '1.0.0' } }),
      [quota, clock],
    );
    expect(r.migrated).toEqual([]);
  });

  it('gives no entry to a manifest without settings', () => {
    const r = normalizeDocument(docWith(validCore), [noSettings]);
    expect(r.doc.modules).not.toHaveProperty('plain');
    expect(r.migrated).toEqual([]);
  });

  it('keeps entries of modules without a manifest untouched', () => {
    const orphan = { _version: '9.9.9', anything: { deep: [1, 2] } };
    const r = normalizeDocument(docWith(validCore, { orphan }), [quota]);
    expect(r.doc.modules.orphan).toEqual(orphan);
    expect(r.migrated).toEqual([]);
  });

  it('treats a non-object modules section as empty', () => {
    const r = normalizeDocument(docWith(validCore, 'nope'), [quota]);
    expect(moduleValues(r.doc, 'quota')).toEqual(quotaDefaults);
  });
});

describe('moduleValues', () => {
  it('returns the values without _version', () => {
    const r = normalizeDocument(docWith(validCore), [clock]);
    expect(moduleValues(r.doc, 'clock')).toEqual({ hour12: false });
  });

  it('returns {} for an unknown module', () => {
    const r = normalizeDocument(docWith(validCore), []);
    expect(moduleValues(r.doc, 'nope')).toEqual({});
  });
});
