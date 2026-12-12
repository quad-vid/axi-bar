# cpamc-quota: AI plan limits in the bar

Shows the remaining quota for accounts reported by your local
[CPA](https://github.com/router-for-me/CLIProxyAPI) through the `cpa-quota-api-extension` plugin.

- **Chip**: a gauge icon coloured by the worst account (ok, warning, critical, failed).
  Hover for the reason.
- **Popover** (click): header with the plugin cache age and `/health` summary, provider filters,
  one card per account, **Check now**, **Open in control center**.
- **Sidebar section** "AI quotas": health summary and one row per account with its lowest remaining quota.

## Requirements

| What           | Needs                                                                                             |
| -------------- | ------------------------------------------------------------------------------------------------- |
| CPA            | v8 or later, with `plugins.enabled` on                                                            |
| Plugin         | `cpa-quota-api-extension` v0.3.x                                                                  |
| Route          | `/v0/management/plugins/cpa-quota-api-extension/v1` (the default `baseUrl`; `/v8` does not exist) |
| Management key | Saved in the Windows Credential Manager (next section)                                            |

## Save the management key

Run this in **your own PowerShell console** (the input is hidden; nothing is written to a file
or to the command line):

```powershell
powershell -NoProfile -File "$env:USERPROFILE\.glzr\zebar\axi-bar\bin\axi.ps1" secret set cpa-management-key
```

Until it is saved the chip shows `failed` with "Save the CPA management key: see Settings → cpamc-quota".
It recovers by itself on the next cycle.

## What it requests, and how often

| Request                    | When                                                                  |
| -------------------------- | --------------------------------------------------------------------- |
| `GET /quotas`              | Every `refreshSeconds` (60-900, default 120) while the bar is visible |
| `GET /health`              | Together with `/quotas`                                               |
| `GET /status`              | At startup and after a failure                                        |
| `GET /quotas?refresh=true` | Only when you press **Check now** (60 s cooldown)                     |

CPA decides when to renew provider data. A normal read reuses the plugin cache (30 min by
default) when fresh and lets CPA refresh it when expired. The age shown in the popover is the
age of CPA's snapshot, not the time since axi last read it.

- **Only bar windows poll.** They share a result through `localStorage` and skip a request when
  that result is younger than 80 % of `refreshSeconds`.
- **The popover and sidebar listen for shared updates.** They make a one-time fallback read when
  opened without a recent result, but don't start another polling loop. **Check now** is the only
  forced refresh, with a cooldown shared by all windows.
- **Notifications** compare each successful cycle with the previous one (the first never
  notifies). Toggles live in Settings → cpamc-quota → `notify`; quota critical, rate limited and
  unauthorized are on by default. Every window may raise the same event, and the core toast limiter
  (shared across windows, 1 per tag every 5 min) keeps it to one.

## Privacy

- Emails are shortened everywhere in the UI (`ana@`).
- Response bodies are never logged: only the route and an error code.
- The key is sent by name (`secret: "cpa-management-key"`); the host adds the header. The module
  never sees it.

## Limits

- Models with matching remaining percentages and reset times can share a display bar. Matching
  values do not prove the models share a quota pool.
- Percentages are the plugin's last cache (up to 30 min old), not live provider data.
- The popover is the core's fixed width, a little narrower than the 400 px artboard.
- Only the origin `http://127.0.0.1:8317` is allowed. Another host or port needs a manifest change.

## Trust

This module is shipped with the bar and holds the `http` and `secrets` permissions. See the
[Trust model](../../docs/modules.md#trust-model). Because it can use your CPA management key,
set `allow-remote: false` in CPA and publish its port on `127.0.0.1` only.
