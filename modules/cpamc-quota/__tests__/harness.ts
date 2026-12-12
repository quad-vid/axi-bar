// Shared helpers for the quota module tests: CPA fixtures and a fake `ctx.http`. Never shipped
// (lives in __tests__/) and never calls the real CPA.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { vi } from 'vitest';
import type { HttpRequest, HttpResponse, ModuleContext } from '../../../core/sdk/types';

const dir = join(import.meta.dirname, '..', '..', '..', 'tests', 'fixtures', 'cpa-quota');
const load = (name: string): unknown => JSON.parse(readFileSync(join(dir, name), 'utf8'));

/** 30 min after the fixtures' `generated_at`. */
export const NOW = Date.parse('2026-11-17T22:52:33Z');

export type Route = 'quotas' | 'health' | 'status';

export const fixtures: Record<Route, unknown> = {
  quotas: load('quotas.json'),
  health: load('health.json'),
  status: load('status.json'),
};

export const ok = (data: unknown): HttpResponse<unknown> => ({ status: 200, ok: true, data });
export const fail = (error: string, status = 0): HttpResponse<unknown> => ({
  status,
  ok: false,
  data: null,
  error,
});

/** Fake `ctx.http`: serves the fixtures by route; `overrides` replace a route's reply. */
export function createHttp() {
  const overrides: Partial<Record<Route, HttpResponse<unknown>>> = {};
  /** `quotas`, `quotas?refresh=true`, `health`, `status` in call order. */
  const calls: string[] = [];
  const requests: HttpRequest[] = [];
  const mock = vi.fn((req: HttpRequest): Promise<HttpResponse<unknown>> => {
    requests.push(req);
    const route = req.url.slice(req.url.lastIndexOf('/') + 1) as Route;
    const refresh = req.query?.refresh;
    calls.push(refresh === undefined ? route : `${route}?refresh=${refresh}`);
    return Promise.resolve(overrides[route] ?? ok(fixtures[route]));
  });
  return {
    http: mock as unknown as ModuleContext['http'],
    mock,
    calls,
    requests,
    overrides,
    count: (route: string) => calls.filter((c) => c === route || c.startsWith(`${route}?`)).length,
  };
}

/** A copy of the health fixture where `authIndex` is in `state`. */
export function healthWith(authIndex: string, state: string): unknown {
  const copy = structuredClone(fixtures.health) as {
    accounts: { auth_index: string; state: string }[];
  };
  const account = copy.accounts.find((a) => a.auth_index === authIndex);
  if (account) account.state = state;
  return copy;
}
