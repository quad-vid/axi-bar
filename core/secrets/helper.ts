// Argument builder for the PowerShell helper `bin/axi.ps1` (secrets, toasts).
// The array joined with single spaces must match `Get-AxiCoreRule` in bin/AxiBar.psm1 exactly.
// These are `-File` invocations: `withPowerShellUtf8` only rewrites `-Command`, so they pass untouched.

export const HELPER_PROGRAM = 'powershell';
/** `secret get` compiles C# on a cold start (~1 s); the shell default (5000) is too tight. */
export const HELPER_TIMEOUT_MS = 15000;

const HELPER_PREFIX = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File'];

export function helperArgs(packDir: string, ...rest: string[]): string[] {
  return [...HELPER_PREFIX, `${packDir}\\bin\\axi.ps1`, ...rest];
}
