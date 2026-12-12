@{
    Severity     = @('Error', 'Warning')
    IncludeRules = @('*')
    # No exclusions: axi.ps1 writes with [Console] and does not use Write-Host.
}
