# gen-cpa-fixtures

Regenerates `tests/fixtures/cpa-quota/*.json` by running the **real code** of the
[cpa-quota-api-extension](https://github.com/dinhkarate/cpa-quota-api-extension) plugin (tag `v0.3.0`).

## What `gen_sample_test.go.txt` contains

A Go test (`TestZZWriteSamples`) that is not part of the plugin. It sets up a **fake CPA host** (`sampleHost`)
with eight accounts and provider responses that mimic the real ones:

- 5 antigravity accounts (`ag1`..`ag5`): `ag1`–`ag4` with remaining fractions 1, 0.8, 0.2 and 0; `ag4` with
  `NextRetryAfter` at 40 min; `ag5` with an expired token (HTTP 401).
- 2 claude accounts (`cl1`, `cl2`; `cl2` exhausted: 100 % in 5 h) and 1 codex account (`cx1`, plan `plus`, 82 % / 41 %).
- Usage events injected by `handleUsage`: one success on `cl1`, one 429 on `cl2` (`Retry-After` 2400),
  three 503s on `ag3` and one 401 on `ag5`.
- Fixed reference clock: 2026-11-18T14:30:00Z. `fetched_at`/`generated_at` come from the real clock.

It then calls the `quotas` and `health` routes (with `refresh=true`), `incidents` and `status`, and writes each
response as indented JSON into the `SAMPLE_OUT` directory.

## Regenerate

Requirements: `git` and `go` (≥ 1.24).

```bash
bash scripts/gen-cpa-fixtures/regen.sh
```

Steps it performs (they can also be done by hand):

1. Clones the plugin into a temporary directory: `git clone --depth 1 --branch v0.3.0
https://github.com/dinhkarate/cpa-quota-api-extension.git`.
2. Copies `gen_sample_test.go.txt` into the clone as `zz_sample_test.go`.
3. Runs `SAMPLE_OUT=<dir> go test -run TestZZWriteSamples -count=1 -v .` inside the clone.
4. Copies `quotas.json`, `health.json`, `incidents.json` and `status.json` to `tests/fixtures/cpa-quota/`.

`regen.sh` accepts an optional output directory as its first argument (defaults to the fixtures).
To update to another plugin version, change `TAG` in `regen.sh` and update
`tests/fixtures/cpa-quota/README.md` and `tests/cpa-fixtures.test.ts`.
