# CPA fixtures (cpa-quota-api-extension)

Real responses from the [cpa-quota-api-extension](https://github.com/dinhkarate/cpa-quota-api-extension) plugin
**v0.3.0** (tag `v0.3.0`), generated on 2026-11-18 by running the plugin code against a simulated CPA host.
No data is real (emails and tokens are made up). Tests never call CPA.

| File             | Plugin route    | Contents                                                                        |
| ---------------- | --------------- | ------------------------------------------------------------------------------- |
| `quotas.json`    | `/v1/quotas`    | `generated_at`, `cache_ttl`, `summary`, `accounts[]` with `models[]`/`windows[]` |
| `health.json`    | `/v1/health`    | `accounts[]` with `state`, `capacity`, `by_state`                               |
| `incidents.json` | `/v1/incidents` | `items[]` of open incidents and `page`                                          |
| `status.json`    | `/v1/status`    | `plugin_id`, `version`, `cache_ttl`, configuration flags                        |

## Ground truth for `modules/quota` (M4-1)

Eight accounts (`generated_at` 2026-11-17T22:22:33Z; `reset_at` values are from 2026-11-18 onwards):

| Account | Provider    | Quota                                                      | Health (`state`) | Incident             |
| ------- | ----------- | ---------------------------------------------------------- | ---------------- | -------------------- |
| `ag1`   | antigravity | models: claude 50 %, gemini 100 % remaining                | `healthy`        | —                    |
| `ag2`   | antigravity | claude 40 % remaining                                      | `healthy`        | —                    |
| `ag3`   | antigravity | claude 10 % remaining                                      | `degraded`       | `upstream_5xx` (503) |
| `ag4`   | antigravity | 0 % remaining (exhausted)                                  | `rate_limited`   | —                    |
| `ag5`   | antigravity | `status: error`, 401 `quota_fetch_failed`, no data         | `unauthorized`   | `unauthorized` (401) |
| `cl1`   | claude      | `five_hour` 38 % used, `seven_day` 61 % used               | `healthy`        | —                    |
| `cl2`   | claude      | `five_hour` 100 % used, `seven_day` 88 % used              | `rate_limited`   | `rate_limited` (429) |
| `cx1`   | codex       | `primary` 82 % used, `secondary` 41 % used, plan `plus`    | `healthy`        | —                    |

Expected summary: `total` 8, `available` 7, `errors` 1; `capacity` `routable` 5, `degraded` 1, `lost` 3.
Note: antigravity uses `remaining_percent` per model; claude and codex use `windows[]` with `used_percent`.

To regenerate, see [`scripts/gen-cpa-fixtures/README.md`](../../../scripts/gen-cpa-fixtures/README.md).
Timestamps change on every generation; everything else is deterministic.
