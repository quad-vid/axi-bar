# Zebar: the systray provider cannot be recreated in one process

Draft of an upstream issue for [glzr-io/zebar](https://github.com/glzr-io/zebar). Not filed yet.

## Summary

In Zebar 3.3.1 on Windows, once a widget page reloads, a new `systray` provider never emits.
Tray icons only come back after restarting Zebar. Other providers (cpu, media, network…) recover after the same reload.

## Environment

| Item   | Value                                                        |
| ------ | ------------------------------------------------------------ |
| Zebar  | 3.3.1 (`C:\Program Files\glzr.io\Zebar\zebar.exe`)           |
| OS     | Windows 11, two monitors                                     |
| Widget | axi-bar `bar` widget (`createProvider({ type: 'systray' })`) |
| Date   | 2026-11-20                                                   |

## Steps to reproduce

1. Start Zebar with a widget that subscribes to `createProvider({ type: 'systray' })`. Icons arrive.
2. Reload the widget page (`location.reload()`, or anything that reloads it).
3. The new page creates the provider again. It never emits: `output` stays `null`, and neither `onOutput` nor `onError` fire.

A smaller repro from the DevTools console of a running widget (remote debugging on), no reload needed:

```js
const a = createProvider({ type: 'systray' });
await a.stop(); // rejects
const b = createProvider({ type: 'systray' });
// b never emits
```

## Observed

- `stop()` rejects with: `Command 'unlisten_provider' failed: Failed to send shutdown signal to provider.`
- A new `systray` provider gets no output for at least 10 s, and none later until Zebar restarts.
- After a Zebar restart, the same code receives icons at once.

## Expected

After `stop()` or a page reload, creating the `systray` provider again emits the current icons, like the other providers do.

## Likely cause (from reading v3.3.1 source)

- `packages/desktop/src/providers/systray/systray_provider.rs`: `start_async` only emits inside `systray.events()`. It never emits the current icons when it starts, so a new instance stays silent until a tray icon changes.
- In the same loop, `ProviderInputMsg::Stop` may not reach the task, which would explain the "Failed to send shutdown signal" error. The old task then keeps the tray hook and the new `Systray::new()` instance gets no events.
- `provider_manager.rs` `create()` re-emits from `emit_cache` when the provider is still cached. After a failed `stop()` the cache entry is removed (`stop` evicts it before sending `Stop`), so there is nothing to re-emit.

Possible fixes: emit the current `systray.icons()` once right after `Systray::new()`, and make sure `Stop` ends the loop and releases the tray hook.

## Workaround in axi-bar

`modules/systray` shows a yellow "Restart Zebar" chip when no emission arrives within 8 s (`STALL_MS`, commit `cf1d1ca`). Remove it once Zebar ships a fix.
