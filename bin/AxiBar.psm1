#Requires -Version 5.1
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:AxiVersion = '0.1.0'

# Secrets (Credential Manager) and toasts live in their own modules; the helpers are used from this scope.
Import-Module (Join-Path $PSScriptRoot 'AxiSecrets.psm1') -Force
Import-Module (Join-Path $PSScriptRoot 'AxiToast.psm1') -Force
Import-Module (Join-Path $PSScriptRoot 'AxiHttp.psm1') -Force

function Get-AxiVersionInfo {
    <#
    .SYNOPSIS
    Returns the axi-bar name and version, and the PowerShell version.
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param()

    [pscustomobject][ordered]@{
        name    = 'axi-bar'
        version = $script:AxiVersion
        ps      = $PSVersionTable.PSVersion.ToString()
    }
}

function Get-AxiHelpText {
    <#
    .SYNOPSIS
    Usage text.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param()

    $lines = @(
        'axi-bar - PowerShell utilities for the Zebar bar'
        ''
        'Usage: axi.ps1 <subcommand> [arguments]'
        ''
        'Subcommands:'
        '  version         Prints {"name","version","ps"} as JSON.'
        '  help            Shows this help.'
        '  index           pending (M1/M3/M4)'
        '  settings-read   pending (M1/M3/M4)'
        '  settings-write  pending (M1/M3/M4)'
        '  secret set <name>     Stores a secret (hidden prompt, interactive console only).'
        '  secret get <name>     Prints only the value (exit 3 if absent).'
        '  secret status <name>  Prints present or absent.'
        '  secret delete <name>  Removes it (prints deleted or absent).'
        '  toast           -Title64 <base64> [-Body64 <base64>] [-Tag <tag>]: Windows toast (UTF-8 base64).'
        '  http <moduleId> <GET|POST|PATCH> <url> <secret|-> [<body base64>]'
        '                  Request to an origin in the module''s permissions.httpNative; prints {status, body} as JSON.'
        '  sync            Generates zpack.json (core base + module and axi helper rules). Flags: -PackDir <path>, -Restart.'
        '  install         Registers the axi-bar AppUserModelID (prints created, updated or unchanged).'
        ''
        'Sidebar shortcut (add it yourself to the GlazeWM config.yaml keybindings, pick any free key):'
        "  - commands: ['shell-exec zebar start-widget-preset --pack axi-bar --widget-name toggle --preset default']"
        "    bindings: ['alt+shift+c']"
    )
    $lines -join [Environment]::NewLine
}

$script:ParamNamePattern = '^[A-Za-z][A-Za-z0-9_]*\z'
$script:TemplateElementPattern = '^(?:[^{}]|\{[A-Za-z][A-Za-z0-9_]*\})*\z'
# Must equal POWERSHELL_UTF8_PREFIX in core/runtime/shell.ts (a vitest test pins both).
$script:PowerShellUtf8Prefix = '[Console]::OutputEncoding=[Text.Encoding]::UTF8;'
# Same patterns as POWERSHELL and COMMAND_FLAG in core/runtime/shell.ts (case-insensitive).
$script:PowerShellProgramPattern = '(^|[\\/])(powershell|pwsh)(\.exe)?$'
$script:PowerShellCommandFlagPattern = '^-(c|command)$'
$script:PlaceholderPattern = '\{([A-Za-z][A-Za-z0-9_]*)\}'
$script:EnumValuePattern = '^[A-Za-z0-9 ._:/=-]{1,200}\z'
$script:ModuleIdPattern = '^[a-z][a-z0-9-]{1,31}\z'
$script:ProgramPattern = '^[A-Za-z0-9._-]{1,64}\z'
$script:Base64Max = 8000
$script:RuleWidgets = @('bar', 'panel', 'sidebar', 'stage')
# Widgets that also get the axi helper rules (settings needs them for "Test connection").
$script:CoreRuleWidgets = @('bar', 'panel', 'sidebar', 'settings', 'stage')
$script:AxiHelperPrefixArgs = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File'
# DIR slot exactly as buildArgsRegex (core/settings/script.ts) emits it; sync replaces it with the pack's own user folder.
$script:SettingsDirSlot = '[A-Za-z]:\\[^'';"]{1,200}'
# AppBar helper (bin/AxiAppBar.cs → bin/axi-appbar.exe). Must equal APPBAR_HELPER_EXE and APPBAR_ARGS_REGEX in
# core/overlays/reserve-script.ts (a vitest test pins both).
$script:AppBarHelperSource = 'AxiAppBar.cs'
$script:AppBarHelperExe = 'axi-appbar.exe'
$script:AppBarArgsRegex = '^reserve [A-Za-z0-9._-]{1,64}$'
# Audio helper (bin/AxiAudio.cs → bin/axi-audio.exe) behind the `spectrum` provider. Must equal AUDIO_HELPER_EXE and
# AUDIO_HELPER_ARGS in core/runtime/spectrum.ts (a vitest test pins both). Allowed for the module widgets.
$script:AudioHelperSource = 'AxiAudio.cs'
$script:AudioHelperExe = 'axi-audio.exe'
$script:AudioArgsRegex = '^capture 60 watch$'
$script:StaticExecKeys = @('program', 'args')
$script:TemplatedExecKeys = @('program', 'argsTemplate', 'params')
$script:CommandKeys = @('program', 'args', 'interval', 'timeoutMs', 'cwd', 'output', 'map')
$script:ParamKeysByType = New-Object 'Collections.Generic.Dictionary[string,object]' ([StringComparer]::Ordinal)
$script:ParamKeysByType['string'] = @('type', 'maxLength')
$script:ParamKeysByType['integer'] = @('type', 'min', 'max')
$script:ParamKeysByType['enum'] = @('type', 'enum')
$script:ParamKeysByType['base64'] = @('type', 'maxLength')
$script:ParamKeysByType['boolean'] = @('type')

function Test-AxiProperty {
    [CmdletBinding()]
    [OutputType([bool])]
    param($Object, [string]$Name)

    ($null -ne $Object) -and ($Object -is [pscustomobject]) -and (@($Object.PSObject.Properties.Name) -ccontains $Name)
}

function Get-AxiMember {
    <#
    .SYNOPSIS
    Case-sensitive property lookup (PowerShell member access is case-insensitive). Returns $null when absent.
    #>
    [CmdletBinding()]
    param($Object, [string]$Name)

    foreach ($prop in $Object.PSObject.Properties) {
        if ($prop.Name -ceq $Name) { return $prop.Value }
    }
    $null
}

function Get-AxiUnknownKey {
    <#
    .SYNOPSIS
    First property of $Object that is not in $Allowed (ordinal), else $null.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param($Object, [string[]]$Allowed)

    foreach ($name in @($Object.PSObject.Properties.Name)) {
        if (@($Allowed) -cnotcontains $name) { return $name }
    }
    $null
}

function Test-AxiStringArray {
    [CmdletBinding()]
    [OutputType([bool])]
    param($Value)

    if ($Value -is [string] -or $Value -isnot [array]) { return $false }
    foreach ($item in $Value) {
        if ($item -isnot [string]) { return $false }
    }
    $true
}

function ConvertTo-AxiRegexEscape {
    <#
    .SYNOPSIS
    Escapes the same character set as escapeRegex in core/runtime/exec-template.ts.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param([string]$Text)

    [regex]::Replace($Text, '[.*+?^${}()|[\]\\]', '\$&')
}

function ConvertTo-AxiParamRegex {
    <#
    .SYNOPSIS
    Unanchored regex fragment for one exec parameter (paramRegex in exec-template.ts).
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory)]$Param)

    switch -CaseSensitive ([string]$Param.type) {
        'string' {
            $max = if (Test-AxiProperty $Param 'maxLength') { [string]$Param.maxLength } else { '200' }
            return '[A-Za-z0-9 ._-]{1,' + $max + '}'
        }
        'integer' { return '-?[0-9]{1,10}' }
        'boolean' { return '(?:true|false)' }
        'enum' {
            $values = @(@($Param.enum) | ForEach-Object { ConvertTo-AxiRegexEscape ([string]$_) })
            return '(?:' + ($values -join '|') + ')'
        }
        'base64' {
            $max = if (Test-AxiProperty $Param 'maxLength') { [string]$Param.maxLength } else { [string]$script:Base64Max }
            return '[A-Za-z0-9+/=]{4,' + $max + '}'
        }
        default { throw "unknown param type '$($Param.type)'" }
    }
}

function Add-AxiPowerShellUtf8 {
    <#
    .SYNOPSIS
    Mirror of withPowerShellUtf8 in core/runtime/shell.ts: the args Zebar actually receives.
    #>
    [CmdletBinding()]
    [OutputType([string[]])]
    param([Parameter(Mandatory)][string]$Program, [AllowEmptyCollection()][string[]]$Element = @())

    $out = @($Element)
    $ci = [Text.RegularExpressions.RegexOptions]::IgnoreCase
    if (-not [regex]::IsMatch($Program, $script:PowerShellProgramPattern, $ci)) { return , $out }
    for ($i = 0; $i -lt $out.Count; $i++) {
        if (-not [regex]::IsMatch($out[$i], $script:PowerShellCommandFlagPattern, $ci)) { continue }
        if ($i + 1 -lt $out.Count -and -not $out[$i + 1].StartsWith($script:PowerShellUtf8Prefix, [StringComparison]::Ordinal)) {
            $out[$i + 1] = $script:PowerShellUtf8Prefix + $out[$i + 1]
        }
        break
    }
    , $out
}

function ConvertTo-AxiArgsRegex {
    <#
    .SYNOPSIS
    Anchored argsRegex for an exec spec; byte-identical to execArgsRegex in exec-template.ts.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory)]$Exec)

    if (-not (Test-AxiProperty $Exec 'argsTemplate')) {
        $sent = Add-AxiPowerShellUtf8 -Program ([string]$Exec.program) -Element ([string[]]@($Exec.args))
        $literal = @($sent | ForEach-Object { ConvertTo-AxiRegexEscape ([string]$_) })
        return '^' + ($literal -join ' ') + '$'
    }
    $parts = @(
        foreach ($element in (Add-AxiPowerShellUtf8 -Program ([string]$Exec.program) -Element ([string[]]@($Exec.argsTemplate)))) {
            $text = [string]$element
            $out = ''
            $last = 0
            foreach ($m in [regex]::Matches($text, $script:PlaceholderPattern)) {
                $out += ConvertTo-AxiRegexEscape $text.Substring($last, $m.Index - $last)
                $out += ConvertTo-AxiParamRegex (Get-AxiMember $Exec.params $m.Groups[1].Value)
                $last = $m.Index + $m.Length
            }
            $out + (ConvertTo-AxiRegexEscape $text.Substring($last))
        }
    )
    '^' + ($parts -join ' ') + '$'
}

function Test-AxiExecParam {
    <#
    .SYNOPSIS
    Returns an error text if a templated exec cannot yield a safe regex, else $null.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory)]$Exec)

    if (-not (Test-AxiProperty $Exec 'argsTemplate') -or -not (Test-AxiProperty $Exec 'params')) {
        return 'argsTemplate and params are both required'
    }
    $template = $Exec.argsTemplate
    if (-not (Test-AxiStringArray $template)) { return 'argsTemplate must be an array of strings' }
    $used = New-Object 'Collections.Generic.Dictionary[string,object]' ([StringComparer]::Ordinal)
    foreach ($element in $template) {
        if ($element -isnot [string]) { return 'argsTemplate must be an array of strings' }
        if ($element -cnotmatch $script:TemplateElementPattern) {
            return 'argsTemplate must contain only literal text and {name} placeholders'
        }
        foreach ($m in [regex]::Matches($element, $script:PlaceholderPattern)) { $used[$m.Groups[1].Value] = $true }
    }
    if ($Exec.params -isnot [pscustomobject]) { return 'params must be an object' }
    $declared = New-Object 'Collections.Generic.Dictionary[string,object]' ([StringComparer]::Ordinal)
    foreach ($prop in $Exec.params.PSObject.Properties) {
        $name = $prop.Name
        $declared[$name] = $true
        if ($name -cnotmatch $script:ParamNamePattern) { return "param '$name' has an invalid name" }
        $problem = Test-AxiParamSpec -Name $name -Param $prop.Value
        if ($problem) { return $problem }
    }
    foreach ($name in $used.Keys) {
        if (-not $declared.ContainsKey($name)) { return "placeholder {$name} is not declared in params" }
    }
    foreach ($name in $declared.Keys) {
        if (-not $used.ContainsKey($name)) { return "param '$name' is not used in argsTemplate" }
    }
    $null
}

function Test-AxiParamSpec {
    [CmdletBinding()]
    [OutputType([string])]
    param([string]$Name, $Param)

    if ($Param -isnot [pscustomobject] -or -not (Test-AxiProperty $Param 'type')) {
        return "param '$Name' must be an object with a type"
    }
    $isInt = { param($v) ($v -is [int]) -or ($v -is [long]) }
    if ($Param.type -isnot [string]) { return "param '$Name' type must be a string" }
    if ($script:ParamKeysByType.ContainsKey([string]$Param.type)) {
        $unknown = Get-AxiUnknownKey -Object $Param -Allowed $script:ParamKeysByType[[string]$Param.type]
        if ($unknown) { return "param '$Name' has unsupported property '$unknown' for type '$($Param.type)'" }
    }
    switch -CaseSensitive ([string]$Param.type) {
        'string' {
            if (-not (Test-AxiProperty $Param 'maxLength')) { return "param '$Name' requires maxLength" }
            $max = $Param.maxLength
            if (-not (& $isInt $max) -or $max -lt 1 -or $max -gt 200) { return "param '$Name' maxLength must be an integer 1..200" }
        }
        'base64' {
            if (Test-AxiProperty $Param 'maxLength') {
                $max = $Param.maxLength
                if (-not (& $isInt $max) -or $max -lt 4 -or $max -gt $script:Base64Max) {
                    return "param '$Name' maxLength must be an integer 4..$($script:Base64Max)"
                }
            }
        }
        'enum' {
            $values = if (Test-AxiProperty $Param 'enum') { $Param.enum } else { $null }
            if ($values -isnot [array] -or $values.Count -eq 0) { return "param '$Name' requires a non-empty enum" }
            foreach ($v in $values) {
                if ($v -isnot [string] -or $v -cnotmatch $script:EnumValuePattern) {
                    return "param '$Name' has an enum value outside [A-Za-z0-9 ._:/=-]{1,200}"
                }
            }
        }
        'integer' {
            foreach ($key in 'min', 'max') {
                if ((Test-AxiProperty $Param $key) -and -not (& $isInt $Param.$key)) { return "param '$Name' $key must be an integer" }
            }
        }
        'boolean' { }
        default { return "param '$Name' has unknown type '$($Param.type)'" }
    }
    $null
}

function Test-AxiStaticExec {
    [CmdletBinding()]
    [OutputType([string])]
    param($Exec)

    if (-not (Test-AxiProperty $Exec 'args')) { return 'args is missing' }
    $list = $Exec.args
    if (-not (Test-AxiStringArray $list)) { return 'args must be an array of strings' }
    $null
}

function Get-AxiExecRule {
    <#
    .SYNOPSIS
    Builds the shell rule for one command/exec, or returns an error text.
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param($Exec, [string[]]$AllowedProgram, [bool]$StaticOnly)

    if ($Exec -isnot [pscustomobject]) { return [pscustomobject]@{ Rule = $null; Error = 'must be an object' } }
    $fail = { param($why) [pscustomobject]@{ Rule = $null; Error = $why } }
    if (-not (Test-AxiProperty $Exec 'program') -or $Exec.program -isnot [string]) { return & $fail 'program is missing' }
    $program = [string]$Exec.program
    if ($program -cnotmatch $script:ProgramPattern) { return & $fail "program '$program' must match [A-Za-z0-9._-]{1,64}" }
    if (@($AllowedProgram) -cnotcontains $program) { return & $fail "program '$program' is not in permissions.shell" }
    $templated = (Test-AxiProperty $Exec 'argsTemplate') -or (Test-AxiProperty $Exec 'params')
    if ($templated -and $StaticOnly) { return & $fail 'command must use static args' }
    $allowedKeys = if ($StaticOnly) { $script:CommandKeys } elseif ($templated) { $script:TemplatedExecKeys } else { $script:StaticExecKeys }
    $unknown = Get-AxiUnknownKey -Object $Exec -Allowed $allowedKeys
    if ($unknown) { return & $fail "unknown property '$unknown'" }
    $why = if ($templated) { Test-AxiExecParam -Exec $Exec } else { Test-AxiStaticExec -Exec $Exec }
    if ($why) { return & $fail $why }
    [pscustomobject]@{
        Rule  = [pscustomobject][ordered]@{ program = $program; argsRegex = (ConvertTo-AxiArgsRegex -Exec $Exec) }
        Error = $null
    }
}

function Get-AxiSingleModuleRule {
    <#
    .SYNOPSIS
    Rules of one module folder. Adds a warning per skipped manifest/command; may throw on unexpected input.
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter(Mandatory)][string]$ModuleDir,
        [Parameter(Mandatory)][string]$ModulesDir,
        [Parameter(Mandatory)]$Warnings,
        [Parameter(Mandatory)]$Utf8
    )

    $dir = $ModuleDir
    $none = , @()
    $manifestPath = Join-Path (Join-Path $ModulesDir $dir) 'manifest.json'
    if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) { return $none }
    $manifest = $null
    try {
        $manifest = [IO.File]::ReadAllText($manifestPath, $Utf8) | ConvertFrom-Json
    }
    catch {
        $Warnings.Add("axi sync: skipping ${dir}: invalid JSON ($($_.Exception.Message))")
        return $none
    }
    if ($manifest -isnot [pscustomobject]) { $Warnings.Add("axi sync: skipping ${dir}: manifest must be an object"); return $none }
    if (-not (Test-AxiProperty $manifest 'id') -or $manifest.id -isnot [string]) { $Warnings.Add("axi sync: skipping ${dir}: id is missing"); return $none }
    $id = [string]$manifest.id
    if ($id -cnotmatch $script:ModuleIdPattern) { $Warnings.Add("axi sync: skipping ${dir}: id '$id' must match [a-z][a-z0-9-]{1,31}"); return $none }

    $allowed = @()
    if (Test-AxiProperty $manifest 'permissions') {
        if ($manifest.permissions -isnot [pscustomobject]) { $Warnings.Add("axi sync: skipping ${dir}: permissions must be an object"); return $none }
        if (Test-AxiProperty $manifest.permissions 'shell') {
            if (-not (Test-AxiStringArray $manifest.permissions.shell)) {
                $Warnings.Add("axi sync: skipping ${dir}: permissions.shell must be an array of strings")
                return $none
            }
            $allowed = @($manifest.permissions.shell)
        }
    }
    $candidates = New-Object 'Collections.Generic.List[object]'
    if (Test-AxiProperty $manifest 'command') {
        $candidates.Add([pscustomobject]@{ Label = "$id command"; Exec = $manifest.command; StaticOnly = $true })
    }
    if (Test-AxiProperty $manifest 'execs') {
        if ($manifest.execs -is [pscustomobject]) {
            foreach ($prop in $manifest.execs.PSObject.Properties) {
                $candidates.Add([pscustomobject]@{ Label = "$id exec $($prop.Name)"; Exec = $prop.Value; StaticOnly = $false })
            }
        }
        else { $Warnings.Add("axi sync: skipping $id execs: must be an object") }
    }
    $built = New-Object 'Collections.Generic.List[object]'
    foreach ($c in $candidates) {
        $one = Get-AxiExecRule -Exec $c.Exec -AllowedProgram $allowed -StaticOnly $c.StaticOnly
        if ($one.Error) { $Warnings.Add("axi sync: skipping $($c.Label): $($one.Error)") }
        else { $built.Add($one.Rule) }
    }
    , $built.ToArray()
}

function Get-AxiModuleRule {
    <#
    .SYNOPSIS
    Reads modules/*/manifest.json (ordinal folder order) and returns Rules and Warnings.
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param([Parameter(Mandatory)][string]$ModulesDir)

    $rules = New-Object 'Collections.Generic.List[object]'
    $warnings = New-Object 'Collections.Generic.List[string]'
    $names = @()
    if (Test-Path -LiteralPath $ModulesDir -PathType Container) {
        $names = @(Get-ChildItem -LiteralPath $ModulesDir -Directory | ForEach-Object { $_.Name })
        [Array]::Sort($names, [StringComparer]::Ordinal)
    }
    $utf8 = New-Object Text.UTF8Encoding $false
    foreach ($dir in $names) {
        try {
            $moduleRules = Get-AxiSingleModuleRule -ModuleDir $dir -ModulesDir $ModulesDir -Warnings $warnings -Utf8 $utf8
            foreach ($r in $moduleRules) { $rules.Add($r) }
        }
        catch {
            $warnings.Add("axi sync: skipping ${dir}: $($_.Exception.Message)")
        }
    }
    [pscustomobject]@{ Rules = $rules.ToArray(); Warnings = $warnings.ToArray() }
}

function Get-AxiModulePermission {
    <#
    .SYNOPSIS
    Distinct secret names (permissions.secrets), the toast flag (permissions.toast) and the native HTTP permissions
    (permissions.httpNative: Id, Origins, Secrets per module) over all valid manifests.
    Invalid manifests are skipped silently (Get-AxiModuleRule already warns); an invalid secret name adds a warning.
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param([Parameter(Mandatory)][string]$ModulesDir)

    $secrets = New-Object 'Collections.Generic.List[string]'
    $warnings = New-Object 'Collections.Generic.List[string]'
    $toast = $false
    $native = New-Object 'Collections.Generic.List[object]'
    $names = @()
    if (Test-Path -LiteralPath $ModulesDir -PathType Container) {
        $names = @(Get-ChildItem -LiteralPath $ModulesDir -Directory | ForEach-Object { $_.Name })
        [Array]::Sort($names, [StringComparer]::Ordinal)
    }
    $utf8 = New-Object Text.UTF8Encoding $false
    foreach ($dir in $names) {
        $manifestPath = Join-Path (Join-Path $ModulesDir $dir) 'manifest.json'
        if (-not (Test-Path -LiteralPath $manifestPath -PathType Leaf)) { continue }
        try { $manifest = [IO.File]::ReadAllText($manifestPath, $utf8) | ConvertFrom-Json } catch { continue }
        if ($manifest -isnot [pscustomobject] -or -not (Test-AxiProperty $manifest 'id') -or $manifest.id -isnot [string]) { continue }
        if ([string]$manifest.id -cnotmatch $script:ModuleIdPattern) { continue }
        if (-not (Test-AxiProperty $manifest 'permissions') -or $manifest.permissions -isnot [pscustomobject]) { continue }
        $perm = $manifest.permissions
        if ((Test-AxiProperty $perm 'toast') -and $perm.toast -is [bool] -and $perm.toast) { $toast = $true }
        if ((Test-AxiProperty $perm 'httpNative') -and $dir -ceq $manifest.id) {
            $cfg = Get-AxiNativeHttpConfig -ModulesDir $ModulesDir -ModuleId $manifest.id
            if ($null -eq $cfg) { $warnings.Add("axi sync: skipping $($manifest.id) httpNative: each origin must also be in permissions.http") }
            else { $native.Add([pscustomobject]@{ Id = [string]$manifest.id; Origins = $cfg.Origins; Secrets = $cfg.Secrets }) }
        }
        if (-not (Test-AxiProperty $perm 'secrets')) { continue }
        if (-not (Test-AxiStringArray $perm.secrets)) {
            $warnings.Add("axi sync: skipping $($manifest.id) secrets: permissions.secrets must be an array of strings")
            continue
        }
        foreach ($secret in @($perm.secrets)) {
            if (-not (Test-AxiSecretName -Name $secret)) {
                $warnings.Add("axi sync: skipping secret '$secret' of $($manifest.id): name must match [a-z0-9][a-z0-9._-]{0,63}")
            }
            elseif (-not $secrets.Contains($secret)) { $secrets.Add($secret) }
        }
    }
    [pscustomobject]@{ Secrets = $secrets.ToArray(); Toast = $toast; NativeHttp = $native.ToArray(); Warnings = $warnings.ToArray() }
}

function Get-AxiCoreRule {
    <#
    .SYNOPSIS
    Rules for the axi helper itself: `secret get <name>` and `secret status <name>` per name, one `toast` rule and one
    `http` rule per module with native HTTP (its id, its origins and its secrets only).
    Never `secret set` or `secret delete`. Uses the resolved absolute path of <PackDir>\bin\axi.ps1.
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter(Mandatory)][string]$PackDir,
        [AllowEmptyCollection()][string[]]$SecretName = @(),
        [bool]$Toast,
        [AllowEmptyCollection()][object[]]$NativeHttp = @()
    )

    $script = Join-Path (Join-Path $PackDir 'bin') 'axi.ps1'
    $head = '^' + (ConvertTo-AxiRegexEscape $script:AxiHelperPrefixArgs) + ' ' + (ConvertTo-AxiRegexEscape $script) + ' '
    $rules = New-Object 'Collections.Generic.List[object]'
    foreach ($name in @($SecretName)) {
        $escaped = ConvertTo-AxiRegexEscape $name
        $rules.Add([pscustomobject][ordered]@{ program = 'powershell'; argsRegex = $head + 'secret get ' + $escaped + '$' })
        $rules.Add([pscustomobject][ordered]@{ program = 'powershell'; argsRegex = $head + 'secret status ' + $escaped + '$' })
    }
    if ($Toast) {
        $b64 = '[A-Za-z0-9+/=]{4,' + $script:Base64Max + '}'
        $regex = $head + 'toast -Title64 ' + $b64 + '(?: -Body64 ' + $b64 + ')?(?: -Tag [A-Za-z0-9][A-Za-z0-9._:-]{0,63})?$'
        $rules.Add([pscustomobject][ordered]@{ program = 'powershell'; argsRegex = $regex })
    }
    foreach ($n in @($NativeHttp | Where-Object { $null -ne $_ })) {
        $origins = (@($n.Origins) | ForEach-Object { ConvertTo-AxiRegexEscape $_ }) -join '|'
        $secrets = (@('-') + @(@($n.Secrets) | ForEach-Object { ConvertTo-AxiRegexEscape $_ })) -join '|'
        $regex = $head + 'http ' + (ConvertTo-AxiRegexEscape $n.Id) + ' (?:GET|POST|PATCH) (?:' + $origins + ')/[A-Za-z0-9._~%/?&=:,+-]{0,2000} (?:' + $secrets + ')(?: [A-Za-z0-9+/=]{4,' + $script:Base64Max + '})?$'
        $rules.Add([pscustomobject][ordered]@{ program = 'powershell'; argsRegex = $regex })
    }
    , $rules.ToArray()
}

function Lock-AxiSettingsWriteRule {
    <#
    .SYNOPSIS
    Replaces the generic DIR slot of any base rule with the regex-escaped absolute <PackDir>\user path.
    Other rules (and rules without the slot) are returned unchanged.
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param($Rule, [Parameter(Mandatory)][string]$PackDir)

    $userDir = ConvertTo-AxiRegexEscape (Join-Path $PackDir 'user')
    $out = New-Object 'Collections.Generic.List[object]'
    foreach ($r in @($Rule | Where-Object { $null -ne $_ })) {
        if ($r.PSObject.Properties['argsRegex'] -and ([string]$r.argsRegex).Contains($script:SettingsDirSlot)) {
            $copy = [pscustomobject][ordered]@{ program = $r.program; argsRegex = ([string]$r.argsRegex).Replace($script:SettingsDirSlot, $userDir) }
            foreach ($p in $r.PSObject.Properties) { if ($p.Name -cne 'program' -and $p.Name -cne 'argsRegex') { $copy | Add-Member -NotePropertyName $p.Name -NotePropertyValue $p.Value } }
            $out.Add($copy)
        }
        else { $out.Add($r) }
    }
    , $out.ToArray()
}

function Merge-AxiRule {
    <#
    .SYNOPSIS
    Base rules first (unchanged), then module rules, de-duplicated by (program, argsRegex).
    #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param($BaseRule, $ModuleRule)

    $seen = New-Object 'Collections.Generic.Dictionary[string,object]' ([StringComparer]::Ordinal)
    $merged = New-Object 'Collections.Generic.List[object]'
    foreach ($r in @($BaseRule | Where-Object { $null -ne $_ })) {
        $seen["$($r.program)`0$($r.argsRegex)"] = $true
        $merged.Add($r)
    }
    foreach ($r in @($ModuleRule | Where-Object { $null -ne $_ })) {
        $key = "$($r.program)`0$($r.argsRegex)"
        if ($seen.ContainsKey($key)) { continue }
        $seen[$key] = $true
        $merged.Add([pscustomobject][ordered]@{ program = $r.program; argsRegex = $r.argsRegex })
    }
    , $merged.ToArray()
}

function Write-AxiFileAtomic {
    [CmdletBinding()]
    [OutputType([void])]
    param([string]$Path, [string]$Text)

    $utf8 = New-Object Text.UTF8Encoding $false
    $tmp = "$Path.$([guid]::NewGuid().ToString('N')).tmp"
    try {
        [IO.File]::WriteAllText($tmp, $Text, $utf8)
        if (Test-Path -LiteralPath $Path -PathType Leaf) { [IO.File]::Replace($tmp, $Path, [NullString]::Value) }  # $null would become '' (invalid path)
        else { [IO.File]::Move($tmp, $Path) }
    }
    finally {
        if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
    }
}

function Install-AxiAppBarHelper {
    <#
    .SYNOPSIS
    Compiles <PackDir>\bin\AxiAppBar.cs into <PackDir>\bin\axi-appbar.exe when the exe is missing or older than the
    source. Returns the exe path, or $null when there is no source. Throws when the compiler fails.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory)][string]$PackDir)

    Install-AxiNativeHelper -PackDir $PackDir -Source $script:AppBarHelperSource -Exe $script:AppBarHelperExe
}

function Install-AxiAudioHelper {
    <#
    .SYNOPSIS
    Compiles <PackDir>\bin\AxiAudio.cs into <PackDir>\bin\axi-audio.exe (the `spectrum` provider) when the exe is
    missing or older than the source. Returns the exe path, or $null when there is no source. Throws when the compiler fails.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory)][string]$PackDir)

    Install-AxiNativeHelper -PackDir $PackDir -Source $script:AudioHelperSource -Exe $script:AudioHelperExe
}

function Install-AxiNativeHelper {
    <#
    .SYNOPSIS
    Compiles <PackDir>\bin\<Source> into <PackDir>\bin\<Exe> when the exe is missing or older than the source.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)][string]$PackDir,
        [Parameter(Mandatory)][string]$Source,
        [Parameter(Mandatory)][string]$Exe
    )

    $bin = Join-Path $PackDir 'bin'
    $source = Join-Path $bin $Source
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) { return $null }
    $exe = Join-Path $bin $Exe
    if ((Test-Path -LiteralPath $exe -PathType Leaf) -and
        (Get-Item -LiteralPath $exe).LastWriteTimeUtc -ge (Get-Item -LiteralPath $source).LastWriteTimeUtc) {
        return $exe
    }
    # Compile next to it, then swap: a sidebar running the old exe never sees a half-written file.
    $tmp = Join-Path $bin ("{0}.{1}.tmp.exe" -f [IO.Path]::GetFileNameWithoutExtension($Exe), [guid]::NewGuid().ToString('N'))
    try {
        $code = [IO.File]::ReadAllText($source, (New-Object Text.UTF8Encoding $false))
        Add-Type -TypeDefinition $code -OutputAssembly $tmp -OutputType ConsoleApplication -ErrorAction Stop
        Move-Item -LiteralPath $tmp -Destination $exe -Force
    }
    finally {
        if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
    }
    $exe
}

function Invoke-AxiSync {
    <#
    .SYNOPSIS
    Generates zpack.json = zpack.base.json + one shell rule per module command + axi helper rules (secret get/status, toast).
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param([Parameter(Mandatory)][string]$PackDir)

    # Resolve against the PowerShell session location (not [Environment]::CurrentDirectory) so a relative -PackDir works.
    $PackDir = $PSCmdlet.SessionState.Path.GetUnresolvedProviderPathFromPSPath($PackDir).TrimEnd('\', '/')
    $utf8 = New-Object Text.UTF8Encoding $false
    $result = { param($code, $out, $err) [pscustomobject]@{ ExitCode = $code; Stdout = $out; Stderr = $err } }
    $basePath = Join-Path $PackDir 'zpack.base.json'
    $outPath = Join-Path $PackDir 'zpack.json'
    try {
        if (-not (Test-Path -LiteralPath $basePath -PathType Leaf)) { throw "zpack.base.json not found in $PackDir" }
        $base = [IO.File]::ReadAllText($basePath, $utf8) | ConvertFrom-Json
        if ($base -isnot [pscustomobject] -or -not (Test-AxiProperty $base 'widgets')) { throw 'zpack.base.json has no widgets' }
    }
    catch {
        return & $result 1 '' "axi sync: $($_.Exception.Message)"
    }

    try {
        $found = Get-AxiModuleRule -ModulesDir (Join-Path $PackDir 'modules')
        $moduleRules = New-Object 'Collections.Generic.List[object]'
        $seen = New-Object 'Collections.Generic.Dictionary[string,object]' ([StringComparer]::Ordinal)
        foreach ($r in $found.Rules) {
            $key = "$($r.program)`0$($r.argsRegex)"
            if (-not $seen.ContainsKey($key)) { $seen[$key] = $true; $moduleRules.Add($r) }
        }
        $perms = Get-AxiModulePermission -ModulesDir (Join-Path $PackDir 'modules')
        $coreRules = Get-AxiCoreRule -PackDir $PackDir -SecretName $perms.Secrets -Toast $perms.Toast -NativeHttp $perms.NativeHttp
        # Without the helper the sidebar falls back to the PowerShell reserve script (slower, same result).
        $appBarWarning = $null
        $appBarRule = $null
        try {
            $appBarExe = Install-AxiAppBarHelper -PackDir $PackDir
            if ($appBarExe) { $appBarRule = [pscustomobject][ordered]@{ program = $appBarExe; argsRegex = $script:AppBarArgsRegex } }
        }
        catch {
            $previous = Join-Path (Join-Path $PackDir 'bin') $script:AppBarHelperExe
            if (Test-Path -LiteralPath $previous -PathType Leaf) {
                # Usually the old exe is running: keep it and its rule, rebuild on the next sync.
                $appBarRule = [pscustomobject][ordered]@{ program = $previous; argsRegex = $script:AppBarArgsRegex }
                $appBarWarning = "axi sync: could not rebuild $($script:AppBarHelperExe), keeping the previous build: $($_.Exception.Message)"
            }
            else { $appBarWarning = "axi sync: could not build $($script:AppBarHelperExe), the sidebar uses PowerShell instead: $($_.Exception.Message)" }
        }
        # Without the audio helper the `spectrum` provider only reports an error; nothing else changes.
        $audioWarning = $null
        $audioRule = $null
        try {
            $audioExe = Install-AxiAudioHelper -PackDir $PackDir
            if ($audioExe) { $audioRule = [pscustomobject][ordered]@{ program = $audioExe; argsRegex = $script:AudioArgsRegex } }
        }
        catch {
            $previous = Join-Path (Join-Path $PackDir 'bin') $script:AudioHelperExe
            if (Test-Path -LiteralPath $previous -PathType Leaf) {
                # A running helper (the stage is open) cannot be replaced: keep it and its rule.
                $audioRule = [pscustomobject][ordered]@{ program = $previous; argsRegex = $script:AudioArgsRegex }
                $audioWarning = "axi sync: could not rebuild $($script:AudioHelperExe), keeping the previous build: $($_.Exception.Message)"
            }
            else { $audioWarning = "axi sync: could not build $($script:AudioHelperExe), the spectrum provider is unavailable: $($_.Exception.Message)" }
        }
        foreach ($widget in @($base.widgets)) {
            if ($script:CoreRuleWidgets -cnotcontains $widget.name) { continue }
            $widgetRules = @()
            if ($script:RuleWidgets -ccontains $widget.name) { $widgetRules += $moduleRules.ToArray() }
            if ($script:RuleWidgets -ccontains $widget.name -and $audioRule) { $widgetRules += $audioRule }
            $widgetRules += $coreRules
            if ($widget.name -ceq 'sidebar' -and $appBarRule) { $widgetRules += $appBarRule }
            if (-not (Test-AxiProperty $widget 'privileges')) {
                $widget | Add-Member -NotePropertyName privileges -NotePropertyValue ([pscustomobject]@{ shellCommands = @() })
            }
            $existing = if (Test-AxiProperty $widget.privileges 'shellCommands') { @($widget.privileges.shellCommands) } else { @() }
            $existing = Lock-AxiSettingsWriteRule -Rule $existing -PackDir $PackDir
            $merged = Merge-AxiRule -BaseRule $existing -ModuleRule $widgetRules
            if (Test-AxiProperty $widget.privileges 'shellCommands') { $widget.privileges.shellCommands = $merged }
            else { $widget.privileges | Add-Member -NotePropertyName shellCommands -NotePropertyValue $merged }
        }
        $text = ($base | ConvertTo-Json -Depth 32) + [Environment]::NewLine
        $current = if (Test-Path -LiteralPath $outPath -PathType Leaf) { [IO.File]::ReadAllText($outPath, $utf8) } else { $null }
        $stderr = (@($found.Warnings) + @($perms.Warnings) + @($appBarWarning, $audioWarning | Where-Object { $_ })) -join [Environment]::NewLine
        if ($current -ceq $text) { return & $result 0 'zpack.json unchanged.' $stderr }
        Write-AxiFileAtomic -Path $outPath -Text $text
    }
    catch {
        return & $result 1 '' "axi sync: $($_.Exception.Message)"
    }
    $coreNote = if ($coreRules.Count -gt 0) { ", $($coreRules.Count) axi helper rule(s)" } else { '' }
    & $result 0 "zpack.json updated: $($moduleRules.Count) module rule(s)$coreNote. Restart Zebar to apply (axi.ps1 sync -Restart)." $stderr
}

function Stop-AxiProcessTree {
    <#
    .SYNOPSIS
    Kills a process and all its descendants (taskkill /T /F).
    #>
    [CmdletBinding(SupportsShouldProcess)]
    [OutputType([void])]
    param([Parameter(Mandatory)][int]$ProcessId)

    if (-not $PSCmdlet.ShouldProcess("process tree $ProcessId", 'Stop')) { return }
    $taskkill = Join-Path $env:SystemRoot 'System32\taskkill.exe'
    & $taskkill /PID $ProcessId /T /F 2>&1 | Out-Null
}

function Restart-AxiZebar {
    <#
    .SYNOPSIS
    Stops Zebar (if running) and starts it again from Program Files.
    #>
    [CmdletBinding(SupportsShouldProcess)]
    [OutputType([void])]
    param()

    $exe = Join-Path $env:ProgramFiles 'glzr.io\Zebar\zebar.exe'
    if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw "zebar.exe not found at $exe" }
    if (-not $PSCmdlet.ShouldProcess('zebar', 'Restart')) { return }
    $running = @(Get-Process -Name 'zebar' -ErrorAction SilentlyContinue)
    foreach ($proc in $running) {
        # /T kills the whole tree: Stop-Process would leave stream-module children orphaned,
        # since a forced kill never runs the widgets' unload hook.
        Stop-AxiProcessTree -ProcessId $proc.Id
    }
    if ($running.Count -gt 0) { $running | Wait-Process -Timeout 10 -ErrorAction SilentlyContinue }
    Start-Process -FilePath $exe | Out-Null
}

function ConvertFrom-AxiSyncArgument {
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param([string[]]$Arguments, [string]$DefaultPackDir)

    $packDir = $DefaultPackDir
    $restart = $false
    $failure = $null
    $i = 0
    $list = @($Arguments | Where-Object { $null -ne $_ })
    while ($i -lt $list.Count) {
        $arg = $list[$i]
        if ($arg -eq '-PackDir') {
            if ($i + 1 -ge $list.Count -or [string]::IsNullOrWhiteSpace($list[$i + 1])) { $failure = "axi sync: -PackDir needs a path"; break }
            $packDir = $list[$i + 1]
            $i += 2
        }
        elseif ($arg -eq '-Restart') { $restart = $true; $i++ }
        else { $failure = "axi sync: unknown argument '$arg'. Usage: axi.ps1 sync [-PackDir <path>] [-Restart]"; break }
    }
    [pscustomobject]@{ PackDir = $packDir; Restart = $restart; Error = $failure }
}

function Invoke-AxiSyncCommand {
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param([string[]]$Arguments)

    $opts = ConvertFrom-AxiSyncArgument -Arguments $Arguments -DefaultPackDir (Split-Path -Parent $PSScriptRoot)
    if ($opts.Error) { return [pscustomobject]@{ ExitCode = 2; Stdout = ''; Stderr = $opts.Error } }
    $r = Invoke-AxiSync -PackDir $opts.PackDir
    if ($r.ExitCode -eq 0 -and $opts.Restart) {
        try { Restart-AxiZebar }
        catch { return [pscustomobject]@{ ExitCode = 1; Stdout = $r.Stdout; Stderr = (@($r.Stderr, "axi sync: $($_.Exception.Message)") | Where-Object { $_ }) -join [Environment]::NewLine } }
    }
    $r
}

function ConvertTo-AxiCommandResult {
    <#
    .SYNOPSIS
    Normalizes a result to ExitCode, Stdout, Stderr, NoNewline (NoNewline: print Stdout without a trailing line break).
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param([Parameter(Mandatory)]$Result)

    $raw = (Test-AxiProperty $Result 'NoNewline') -and [bool]$Result.NoNewline
    [pscustomobject][ordered]@{ ExitCode = $Result.ExitCode; Stdout = $Result.Stdout; Stderr = $Result.Stderr; NoNewline = $raw }
}

function Invoke-AxiCommand {
    <#
    .SYNOPSIS
    Dispatches a subcommand. Returns ExitCode, Stdout and Stderr without writing anything to the console.
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [AllowNull()][AllowEmptyString()][string]$Command,
        [AllowNull()][string[]]$Arguments
    )

    $exitCode = 0
    $stdout = ''
    $stderr = ''

    if ([string]::IsNullOrEmpty($Command) -or $Command -eq 'help') {
        $stdout = Get-AxiHelpText
    }
    elseif ($Command -eq 'version') {
        $stdout = Get-AxiVersionInfo | ConvertTo-Json -Compress
    }
    elseif ($Command -eq 'sync') {
        return ConvertTo-AxiCommandResult (Invoke-AxiSyncCommand -Arguments $Arguments)
    }
    elseif ($Command -eq 'secret') {
        return ConvertTo-AxiCommandResult (Invoke-AxiSecretCommand -Arguments $Arguments)
    }
    elseif ($Command -eq 'toast') {
        return ConvertTo-AxiCommandResult (Invoke-AxiToastCommand -Arguments $Arguments)
    }
    elseif ($Command -eq 'http') {
        return ConvertTo-AxiCommandResult (Invoke-AxiHttpCommand -Arguments $Arguments -PackDir (Split-Path -Parent $PSScriptRoot))
    }
    elseif ($Command -eq 'install') {
        return ConvertTo-AxiCommandResult (Invoke-AxiInstallCommand -Arguments $Arguments)
    }
    elseif ($Command -in @('index', 'settings-read', 'settings-write')) {
        $stderr = "axi: subcommand '$Command' is pending (M1/M3/M4)."
        $exitCode = 2
    }
    else {
        $stderr = "axi: unknown subcommand '$Command'. Use 'help'."
        $exitCode = 2
    }

    ConvertTo-AxiCommandResult ([pscustomobject]@{ ExitCode = $exitCode; Stdout = $stdout; Stderr = $stderr })
}

Export-ModuleMember -Function Get-AxiVersionInfo, Get-AxiHelpText, Invoke-AxiCommand, ConvertTo-AxiArgsRegex, Get-AxiModuleRule, Get-AxiModulePermission, Get-AxiCoreRule, Install-AxiAppBarHelper, Install-AxiAudioHelper, Lock-AxiSettingsWriteRule, ConvertTo-AxiRegexEscape, Invoke-AxiSync, Restart-AxiZebar, Stop-AxiProcessTree
