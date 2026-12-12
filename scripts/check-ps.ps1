#Requires -Version 5.1
<#
.SYNOPSIS
Runs PSScriptAnalyzer and Pester 5 on the axi-bar PowerShell code.
.PARAMETER RepoRoot
Repo root (defaults to the parent of scripts/).
#>
[CmdletBinding()]
param(
    [string]$RepoRoot = (Split-Path -Parent $PSScriptRoot)
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$MinPester = [version]'5.5.0'
$MinAnalyzer = [version]'1.21.0'
$MaxPester = [version]'5.99.99'  # Pester 5.x; 6 changes behavior

function Install-IfMissing {
    param([string]$Name, [version]$MinimumVersion, [version]$MaximumVersion = [version]'99.0')
    $found = Get-Module -ListAvailable -Name $Name | Where-Object { $_.Version -ge $MinimumVersion -and $_.Version -le $MaximumVersion }
    if ($found) { return }
    Write-Information "Installing $Name >= $MinimumVersion (CurrentUser)..." -InformationAction Continue
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    if (-not (Get-PackageProvider -Name NuGet -ListAvailable -ErrorAction SilentlyContinue | Where-Object { $_.Version -ge [version]'2.8.5.201' })) {
        Install-PackageProvider -Name NuGet -MinimumVersion 2.8.5.201 -Scope CurrentUser -Force | Out-Null
    }
    # -SkipPublisherCheck -Force: needed to upgrade the Pester 3.4 that ships with Windows.
    Install-Module -Name $Name -MinimumVersion $MinimumVersion -MaximumVersion $MaximumVersion -Scope CurrentUser `
        -Repository PSGallery -SkipPublisherCheck -Force -AllowClobber
}

try {
    Install-IfMissing -Name 'Pester' -MinimumVersion $MinPester -MaximumVersion $MaxPester
    Install-IfMissing -Name 'PSScriptAnalyzer' -MinimumVersion $MinAnalyzer

    Import-Module Pester -MinimumVersion $MinPester -MaximumVersion $MaxPester -Force
    Import-Module PSScriptAnalyzer -MinimumVersion $MinAnalyzer -Force

    $failed = $false

    Write-Information '== PSScriptAnalyzer ==' -InformationAction Continue
    $settings = Join-Path $RepoRoot 'PSScriptAnalyzerSettings.psd1'
    $findings = @()
    foreach ($dir in 'bin', 'scripts', 'tests/ps') {
        $path = Join-Path $RepoRoot $dir
        if (Test-Path $path) {
            $findings += @(Invoke-ScriptAnalyzer -Path $path -Recurse -Settings $settings)
        }
    }
    if ($findings.Count -gt 0) {
        $table = $findings | Format-Table RuleName, Severity, ScriptName, Line, Message -AutoSize -Wrap | Out-String -Width 200
        Write-Information -MessageData $table -InformationAction Continue
        Write-Error "PSScriptAnalyzer: $($findings.Count) finding(s)." -ErrorAction Continue
        $failed = $true
    }

    Write-Information '== Pester ==' -InformationAction Continue
    $config = New-PesterConfiguration
    $config.Run.Path = Join-Path $RepoRoot 'tests/ps'
    $config.Run.PassThru = $true
    $config.Output.Verbosity = 'Detailed'
    $result = Invoke-Pester -Configuration $config
    if ($result.FailedCount -gt 0 -or $result.Result -ne 'Passed') {
        Write-Error "Pester: $($result.FailedCount) failed test(s)." -ErrorAction Continue
        $failed = $true
    }

    if ($failed) { exit 1 }
    Write-Information 'check:ps OK' -InformationAction Continue
    exit 0
}
catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
