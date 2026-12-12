// @vitest-environment node
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = join(import.meta.dirname, 'fixtures', 'cpa-quota');

interface Account {
  auth_index: string;
  provider: string;
  status?: string;
  state?: string;
  models?: unknown[];
  windows?: unknown[];
}
interface Doc {
  accounts: Account[];
  summary: { total: number; errors: number; by_provider: Record<string, number> };
  cache_ttl: string;
  generated_at: string;
  plugin_id: string;
  version: string;
  items: { auth_index: string; state: string }[];
  capacity: { total: number; routable: number };
}

function load(name: string): Doc {
  return JSON.parse(readFileSync(join(dir, `${name}.json`), 'utf8')) as Doc;
}

describe('CPA fixtures (plugin v0.3.0)', () => {
  it('quotas: shape and ground truth', () => {
    const q = load('quotas');
    expect(q.cache_ttl).toBe('30m0s');
    expect(Number.isNaN(Date.parse(q.generated_at))).toBe(false);
    expect(q.accounts).toHaveLength(8);
    expect(q.summary).toMatchObject({
      total: 8,
      errors: 1,
      by_provider: { antigravity: 5, claude: 2, codex: 1 },
    });
    expect(q.accounts.find((a) => a.auth_index === 'ag5')?.status).toBe('error');
    expect(q.accounts.find((a) => a.auth_index === 'ag1')?.models).toHaveLength(5);
    expect(q.accounts.find((a) => a.auth_index === 'cx1')?.windows).toHaveLength(2);
  });

  it('health: every account has a state and capacity adds up', () => {
    const h = load('health');
    expect(h.accounts).toHaveLength(8);
    expect(h.accounts.every((a) => typeof a.state === 'string')).toBe(true);
    expect(h.capacity).toMatchObject({ total: 8, routable: 5 });
  });

  it('status: plugin id and version', () => {
    const s = load('status');
    expect(s.plugin_id).toBe('cpa-quota-api-extension');
    expect(s.version).toBe('0.3.0');
  });

  it('incidents: list with items', () => {
    const i = load('incidents');
    expect(i.items.map((x) => x.state).sort()).toEqual([
      'rate_limited',
      'unauthorized',
      'upstream_5xx',
    ]);
  });
});
