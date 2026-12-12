# ADR 0001 · HTTP requests through a native helper for apps that reject browsers

21 Nov 2026 · **Accepted.** Full context in [`tasks-design.md`](../tasks-design.md) §3–4 and spike S13 in
[`spikes.md`](../spikes.md).

## Context

`ctx.http` makes requests with `fetch` from the Zebar WebView, and the WebView always sends `Origin:
http://127.0.0.1:6124`. The Super Productivity local API rejects any request carrying an `Origin` header with a 403, on
purpose and with no setting to change it. Zebar does not offer native HTTP to widgets: only `shellExec`/`shellSpawn`. All
the open SP integrations that live in a panel (KDE, Omarchy, GNOME) or in a Tauri app make the request from a native
process.

## Decision

- An origin in `permissions.httpNative` (which must also be in `permissions.http`) goes through `axi.ps1 http <module>
<GET|POST|PATCH> <url> <secret|-> [base64 body]`, not through `fetch`. The module keeps using `ctx.http`.
- The helper reads the token itself: first from the files in that secret's `permissions.secretFiles`, then from the
  Credential Manager. The token never goes through the WebView or the command line, and it is masked if the server
  echoes it back.
- No proxy (`HttpWebRequest` with `Proxy = $null`: PowerShell 5.1 has no `-NoProxy`), no redirects, no `Origin`.
- `axi.ps1 sync` generates one exact rule per module: its id, its origins, its secrets, the three methods, restricted URL
  characters and a base64 body of up to 8000 characters. The helper re-checks everything against the installed manifest.
- `ctx.http` supports `PATCH` on both paths.

## Consequences

- Every request starts PowerShell: ~0.5 s and ~0.47 s of CPU (S13). Modules have to poll sparingly and share results
  across windows.
- The next connector to an app that rejects browsers only has to declare its origin.
- A module can ask the helper to read a file and send it as a token to one of its origins. This is consistent with the
  trust model (all modules are trusted, PRD §4.7) and is limited to the module's declared origins.

## Rejected alternatives

- Direct `fetch`: a 403 with no way out.
- `curl.exe` with the token in the arguments: visible to any process. `curl -H @-` needs stdin, which does not work in
  Zebar 3.3.1 (S1).
- A local proxy or a resident process: fixed memory and another open port for data that changes rarely. Kept as plan B if
  the per-request cost becomes a problem.
