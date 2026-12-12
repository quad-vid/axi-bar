# Security policy

## Supported versions

Only the latest release receives fixes.

## Reporting a vulnerability

Do not open a public issue. Report it privately through
[GitHub security advisories](https://github.com/quad-vid/axi-bar/security/advisories/new).

Include the affected version, the module or script involved, and steps to reproduce. You should get a first answer
within 7 days.

## Scope

axi-bar runs PowerShell helpers (`bin/`) and stores module secrets (API tokens) through the host. Reports about
secret handling, command execution from module manifests, or HTTP requests that leak credentials are in scope.
