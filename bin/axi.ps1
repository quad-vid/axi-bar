#Requires -Version 5.1
[CmdletBinding()]
param(
    [Parameter(Position = 0)]
    [string]$Command,

    [Parameter(ValueFromRemainingArguments = $true)]
    [string[]]$Arguments
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

Import-Module (Join-Path $PSScriptRoot 'AxiBar.psm1') -Force

# Run with -File, so the '-Command' UTF-8 prefix does not apply: force UTF-8 (no BOM) on stdout/stderr.
try { [Console]::OutputEncoding = New-Object Text.UTF8Encoding $false }
catch { Write-Verbose "axi: could not set the console output encoding: $($_.Exception.Message)" }

$result = Invoke-AxiCommand -Command $Command -Arguments $Arguments
if ($result.Stdout) {
    if ($result.NoNewline) {
        # Raw UTF-8 bytes to the stdout stream: independent of the console code page.
        $bytes = (New-Object Text.UTF8Encoding $false).GetBytes([string]$result.Stdout)
        $stream = [Console]::OpenStandardOutput()
        $stream.Write($bytes, 0, $bytes.Length)
        $stream.Flush()
    }
    else { [Console]::Out.WriteLine($result.Stdout) }
}
if ($result.Stderr) { [Console]::Error.WriteLine($result.Stderr) }
exit $result.ExitCode
