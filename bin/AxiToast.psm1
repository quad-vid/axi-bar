#Requires -Version 5.1
# Windows toast from Windows PowerShell 5.1 under a registered AppUserModelID (promoted from spike S12).
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:AppId = 'axi-bar'
$script:AppKey = 'HKCU:\Software\Classes\AppUserModelId\axi-bar'
$script:Base64Max = 8000
$script:Base64Pattern = '^[A-Za-z0-9+/]*={0,2}\z'
# First char alphanumeric: a leading '-' would be taken as a parameter name by PowerShell's binder.
$script:TagPattern = '^[A-Za-z0-9][A-Za-z0-9._:-]*\z'

function ConvertFrom-AxiBase64 {
    <#
    .SYNOPSIS
    Decodes a base64 string as UTF-8 text. Throws on invalid base64 or invalid UTF-8.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)][AllowEmptyString()][string]$Value
    )

    if ($Value.Length -eq 0) { return '' }
    if ($Value -cnotmatch $script:Base64Pattern -or ($Value.Length % 4) -ne 0) {
        throw 'Invalid base64 argument.'
    }
    $bytes = [Convert]::FromBase64String($Value)
    $strict = New-Object System.Text.UTF8Encoding -ArgumentList @($false, $true)
    try { return $strict.GetString($bytes) }
    catch { throw 'Base64 argument is not valid UTF-8.' }
}

function ConvertTo-AxiBase64 {
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory)][AllowEmptyString()][string]$Text)

    [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($Text))
}

function Test-AxiToastTag {
    <#
    .SYNOPSIS
    Tag/group rules of ToastNotification: 1-64 chars (Windows 10 1709+ limit), no control chars.
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param([AllowNull()][AllowEmptyString()][string]$Value)

    return (-not [string]::IsNullOrEmpty($Value)) -and $Value.Length -le 64 -and ($Value -cmatch $script:TagPattern)
}

function ConvertTo-AxiToastXml {
    <#
    .SYNOPSIS
    Builds the ToastGeneric XML with XML-escaped title and body.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)][ValidateNotNullOrEmpty()][string]$Title,
        [AllowEmptyString()][string]$Body = ''
    )

    $t = [Security.SecurityElement]::Escape($Title)
    $b = [Security.SecurityElement]::Escape($Body)
    $bodyNode = if ($b.Length -gt 0) { "<text>$b</text>" } else { '' }
    return "<toast><visual><binding template=""ToastGeneric""><text>$t</text>$bodyNode</binding></visual></toast>"
}

function Register-AxiAppId {
    <#
    .SYNOPSIS
    Idempotently registers HKCU\Software\Classes\AppUserModelId\axi-bar. Returns 'created' or 'updated' or 'unchanged'.
    #>
    [CmdletBinding(SupportsShouldProcess)]
    [OutputType([string])]
    param([string]$IconUri)

    if (-not $PSCmdlet.ShouldProcess($script:AppKey, 'Register AppUserModelID')) { return 'skipped' }
    $state = 'unchanged'
    if (-not (Test-Path -LiteralPath $script:AppKey)) {
        New-Item -Path $script:AppKey -Force | Out-Null
        $state = 'created'
    }
    $cur = Get-ItemProperty -LiteralPath $script:AppKey
    if (-not $cur.PSObject.Properties['DisplayName'] -or $cur.DisplayName -ne 'axi-bar') {
        Set-ItemProperty -LiteralPath $script:AppKey -Name DisplayName -Value 'axi-bar'
        if ($state -eq 'unchanged') { $state = 'updated' }
    }
    if ($IconUri) {
        if (-not $cur.PSObject.Properties['IconUri'] -or $cur.IconUri -ne $IconUri) {
            Set-ItemProperty -LiteralPath $script:AppKey -Name IconUri -Value $IconUri
            if ($state -eq 'unchanged') { $state = 'updated' }
        }
    }
    return $state
}

function Unregister-AxiAppId {
    [CmdletBinding(SupportsShouldProcess)]
    [OutputType([void])]
    param()

    if ($PSCmdlet.ShouldProcess($script:AppKey, 'Remove AppUserModelID')) {
        Remove-Item -LiteralPath $script:AppKey -Recurse -ErrorAction SilentlyContinue
    }
}

function Show-AxiToast {
    <#
    .SYNOPSIS
    Shows a toast. The same Tag+Group replaces a previous toast.
    #>
    [CmdletBinding(SupportsShouldProcess)]
    [OutputType([void])]
    param(
        [Parameter(Mandatory)][string]$Title,
        [string]$Body = '',
        [string]$Tag = 'axi-default',
        [string]$Group = 'axi-bar'
    )

    if (-not (Test-AxiToastTag -Value $Tag)) { throw "Invalid tag '$Tag'." }
    if (-not (Test-AxiToastTag -Value $Group)) { throw "Invalid group '$Group'." }
    if (-not $PSCmdlet.ShouldProcess($script:AppId, 'Show toast')) { return }

    [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
    [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
    $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
    $xml.LoadXml((ConvertTo-AxiToastXml -Title $Title -Body $Body))
    $toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
    $toast.Tag = $Tag
    $toast.Group = $Group
    [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($script:AppId).Show($toast)
}

function Get-AxiToastSetting {
    <#
    .SYNOPSIS
    Reads the per-app notification switches (HKCU ...\Notifications\Settings\axi-bar) and the global toast switch, if present.
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param()

    $appKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\axi-bar'
    $pushKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\PushNotifications'
    $app = if (Test-Path -LiteralPath $appKey) { Get-ItemProperty -LiteralPath $appKey } else { $null }
    $push = if (Test-Path -LiteralPath $pushKey) { Get-ItemProperty -LiteralPath $pushKey } else { $null }
    $enabled = if ($app -and $app.PSObject.Properties['Enabled']) { $app.Enabled } else { 'absent (default: enabled)' }
    $global = if ($push -and $push.PSObject.Properties['ToastEnabled']) { $push.ToastEnabled } else { 'absent (default: enabled)' }
    [pscustomobject]@{ AppEnabled = $enabled; GlobalToastEnabled = $global }
}

function ConvertFrom-AxiToastArgument {
    <#
    .SYNOPSIS
    Parses `-Title64 <b64> [-Body64 <b64>] [-Tag <tag>]`. Returns Title, Body, Tag and Error (null when valid).
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param([AllowNull()][string[]]$Arguments)

    $usage = 'Usage: axi.ps1 toast -Title64 <base64> [-Body64 <base64>] [-Tag <tag>]'
    $out = [pscustomobject]@{ Title = ''; Body = ''; Tag = 'axi-default'; Error = $null }
    $list = @($Arguments | Where-Object { $null -ne $_ })
    $title64 = $null
    $body64 = ''
    $seen = @{}
    for ($i = 0; $i -lt $list.Count; $i += 2) {
        $flag = $list[$i]
        if (@('-Title64', '-Body64', '-Tag') -cnotcontains $flag -or $seen.ContainsKey($flag) -or $i + 1 -ge $list.Count) {
            $out.Error = $usage
            return $out
        }
        $seen[$flag] = $true
        switch -CaseSensitive ($flag) {
            '-Title64' { $title64 = $list[$i + 1] }
            '-Body64' { $body64 = $list[$i + 1] }
            default { $out.Tag = $list[$i + 1] }
        }
    }
    if ([string]::IsNullOrEmpty($title64)) { $out.Error = $usage; return $out }
    if ($title64.Length -gt $script:Base64Max -or $body64.Length -gt $script:Base64Max) {
        $out.Error = "axi toast: base64 argument longer than $($script:Base64Max) characters."
        return $out
    }
    if (-not (Test-AxiToastTag -Value $out.Tag)) {
        $out.Error = 'axi toast: invalid tag (1-64 chars of [A-Za-z0-9._:-], first one alphanumeric).'
        return $out
    }
    try {
        $out.Title = ConvertFrom-AxiBase64 -Value $title64
        $out.Body = ConvertFrom-AxiBase64 -Value $body64
    }
    catch {
        $out.Error = "axi toast: $($_.Exception.Message)"
        return $out
    }
    if ($out.Title.Trim().Length -eq 0) { $out.Error = 'axi toast: empty title.' }
    $out
}

function Invoke-AxiToastCommand {
    <#
    .SYNOPSIS
    `toast -Title64 <b64> [-Body64 <b64>] [-Tag <tag>]`. Registers the AppID if missing, then shows the toast
    (group "axi-bar"). Exit codes: 0 shown, 2 bad input, 1 runtime failure. -Show and -Register are injection points for tests.
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [AllowNull()][string[]]$Arguments,
        [scriptblock]$Show = { param($Title, $Body, $Tag) Show-AxiToast -Title $Title -Body $Body -Tag $Tag -Group 'axi-bar' },
        [scriptblock]$Register = { Register-AxiAppId }
    )

    $parsed = ConvertFrom-AxiToastArgument -Arguments $Arguments
    if ($parsed.Error) { return [pscustomobject]@{ ExitCode = 2; Stdout = ''; Stderr = $parsed.Error; NoNewline = $false } }
    try {
        & $Register | Out-Null
        & $Show $parsed.Title $parsed.Body $parsed.Tag | Out-Null
    }
    catch {
        return [pscustomobject]@{ ExitCode = 1; Stdout = ''; Stderr = "axi toast: $($_.Exception.Message)"; NoNewline = $false }
    }
    [pscustomobject]@{ ExitCode = 0; Stdout = 'shown'; Stderr = ''; NoNewline = $false }
}

function Invoke-AxiInstallCommand {
    <#
    .SYNOPSIS
    `install`: registers the AppUserModelID idempotently. Prints created/updated/unchanged.
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param([AllowNull()][string[]]$Arguments, [scriptblock]$Register = { Register-AxiAppId })

    if (@($Arguments | Where-Object { $null -ne $_ }).Count -gt 0) {
        return [pscustomobject]@{ ExitCode = 2; Stdout = ''; Stderr = 'Usage: axi.ps1 install'; NoNewline = $false }
    }
    try { $state = [string](& $Register) }
    catch { return [pscustomobject]@{ ExitCode = 1; Stdout = ''; Stderr = "axi install: $($_.Exception.Message)"; NoNewline = $false } }
    [pscustomobject]@{ ExitCode = 0; Stdout = $state; Stderr = ''; NoNewline = $false }
}

Export-ModuleMember -Function ConvertFrom-AxiBase64, ConvertTo-AxiBase64, Test-AxiToastTag, ConvertTo-AxiToastXml, Register-AxiAppId, Unregister-AxiAppId, Show-AxiToast, Get-AxiToastSetting, ConvertFrom-AxiToastArgument, Invoke-AxiToastCommand, Invoke-AxiInstallCommand
