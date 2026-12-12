#Requires -Version 5.1
# `axi.ps1 http`: HTTP requests made outside the webview, for local apps that refuse browser requests
# (Super Productivity rejects any request carrying an Origin header). The token is read here, from a
# file the module declares or from the Credential Manager, and never reaches the webview or the command line.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

Import-Module (Join-Path $PSScriptRoot 'AxiSecrets.psm1')

$script:HttpModuleIdPattern = '^[a-z][a-z0-9-]{1,31}\z'
$script:HttpOriginPattern = '^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?\z'
# Characters a request target may contain once the core has encoded it (no spaces, no quotes).
$script:HttpTargetPattern = '^/[A-Za-z0-9._~%/?&=:,+-]{0,2000}\z'
$script:HttpMethods = @('GET', 'POST', 'PATCH')
$script:HttpBodyMax = 8000
$script:HttpTimeoutMs = 10000
$script:HttpResponseMax = 1MB
$script:TokenMax = 4096

function Get-AxiNativeHttpConfig {
    <#
    .SYNOPSIS
    The native-HTTP permissions of one installed module: origins (permissions.httpNative, also in permissions.http),
    secret names (permissions.secrets) and token files per secret (permissions.secretFiles). $null if unusable.
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param([Parameter(Mandatory)][string]$ModulesDir, [Parameter(Mandatory)][string]$ModuleId)

    if ($ModuleId -cnotmatch $script:HttpModuleIdPattern) { return $null }
    $path = Join-Path (Join-Path $ModulesDir $ModuleId) 'manifest.json'
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return $null }
    try { $manifest = [IO.File]::ReadAllText($path, (New-Object Text.UTF8Encoding $false)) | ConvertFrom-Json }
    catch { return $null }
    if ($manifest -isnot [pscustomobject] -or $null -eq $manifest.PSObject.Properties['id'] -or $manifest.id -cne $ModuleId) { return $null }
    $perm = if ($manifest.PSObject.Properties['permissions']) { $manifest.permissions } else { $null }
    if ($perm -isnot [pscustomobject]) { return $null }

    $strings = { param($v) @($v | Where-Object { $_ -is [string] }) }
    $http = if ($perm.PSObject.Properties['http']) { & $strings $perm.http } else { @() }
    $native = if ($perm.PSObject.Properties['httpNative']) { & $strings $perm.httpNative } else { @() }
    $origins = @($native | Where-Object { $_ -cmatch $script:HttpOriginPattern -and $http -ccontains $_ })
    if ($origins.Count -eq 0) { return $null }
    $secrets = if ($perm.PSObject.Properties['secrets']) { @(& $strings $perm.secrets | Where-Object { Test-AxiSecretName -Name $_ }) } else { @() }
    $files = @{}
    if ($perm.PSObject.Properties['secretFiles'] -and $perm.secretFiles -is [pscustomobject]) {
        foreach ($p in $perm.secretFiles.PSObject.Properties) {
            if ($secrets -ccontains $p.Name) { $files[$p.Name] = @(& $strings $p.Value) }
        }
    }
    [pscustomobject]@{ Origins = $origins; Secrets = $secrets; SecretFiles = $files }
}

function Get-AxiHttpToken {
    <#
    .SYNOPSIS
    The token for a secret: the first existing file of $File (%VAR% expanded, trimmed), else the Credential Manager.
    Returns $null when there is none.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory)][string]$Name, [AllowEmptyCollection()][string[]]$File = @())

    foreach ($f in @($File)) {
        $expanded = [Environment]::ExpandEnvironmentVariables($f)
        if (-not [IO.Path]::IsPathRooted($expanded) -or -not (Test-Path -LiteralPath $expanded -PathType Leaf)) { continue }
        if ((Get-Item -LiteralPath $expanded).Length -gt $script:TokenMax) { continue }
        $text = ([IO.File]::ReadAllText($expanded)).Trim()
        if ($text -ne '') { return $text }
    }
    Get-AxiSecret -Name $Name
}

function Invoke-AxiHttpRequest {
    <#
    .SYNOPSIS
    One request without proxy, redirects or Origin. Returns Status and Body (text), or Status 0 and Error
    (timeout, network, too_large). Never throws for transport errors.
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param(
        [Parameter(Mandatory)][string]$Method,
        [Parameter(Mandatory)][string]$Url,
        [AllowNull()][string]$Token,
        [AllowNull()][string]$Body,
        [int]$TimeoutMs = $script:HttpTimeoutMs
    )

    $fail = { param($e) [pscustomobject]@{ Status = 0; Body = $null; Error = $e } }
    # PowerShell may wrap the WebException (MethodInvocationException): find it, or $null.
    $webError = {
        param($ex)
        while ($null -ne $ex -and $ex -isnot [Net.WebException]) { $ex = $ex.InnerException }
        $ex
    }
    $reason = { param($ex) if ($null -ne $ex -and $ex.Status -eq [Net.WebExceptionStatus]::Timeout) { 'timeout' } else { 'network' } }
    try {
        $req = [Net.HttpWebRequest]::Create($Url)
        $req.Method = $Method
        $req.Proxy = $null                 # Windows PowerShell has no -NoProxy; never hand the token to a proxy
        $req.AllowAutoRedirect = $false    # a redirect could carry the token to another origin
        $req.ServicePoint.Expect100Continue = $false  # send the body at once instead of waiting for 100-continue
        $req.Timeout = $TimeoutMs
        $req.ReadWriteTimeout = $TimeoutMs
        $req.Accept = 'application/json'
        if ($Token) { $req.Headers['Authorization'] = "Bearer $Token" }
        # [string] parameters turn $null into '': an empty body means no body.
        if (-not [string]::IsNullOrEmpty($Body)) {
            $bytes = (New-Object Text.UTF8Encoding $false).GetBytes($Body)
            $req.ContentType = 'application/json'
            $req.ContentLength = $bytes.Length
            $stream = $req.GetRequestStream()
            try { $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
        }
        $res = $null
        try { $res = $req.GetResponse() }
        catch {
            $web = & $webError $_.Exception
            # An HTTP error status still has a response to read; anything else is a transport failure.
            if ($null -eq $web -or $null -eq $web.Response) { return & $fail (& $reason $web) }
            $res = $web.Response
        }
        try {
            $status = [int]$res.StatusCode
            $buffer = New-Object IO.MemoryStream
            $in = $res.GetResponseStream()
            $chunk = New-Object byte[] 65536
            while (($n = $in.Read($chunk, 0, $chunk.Length)) -gt 0) {
                if ($buffer.Length + $n -gt $script:HttpResponseMax) { return & $fail 'too_large' }
                $buffer.Write($chunk, 0, $n)
            }
            $text = (New-Object Text.UTF8Encoding $false).GetString($buffer.ToArray())
        }
        finally { $res.Close() }
        [pscustomobject]@{ Status = $status; Body = $text; Error = $null }
    }
    catch {
        & $fail (& $reason (& $webError $_.Exception))
    }
}

function Invoke-AxiHttpCommand {
    <#
    .SYNOPSIS
    `http <moduleId> <GET|POST|PATCH> <url> <secret|-> [<body base64>]`. The url's origin must be in the module's
    permissions.httpNative. Stdout is one JSON line: {"status":200,"body":"..."} or {"status":0,"error":"..."}
    (exit 0); bad usage exits 2. The token is never printed: an echo in the body is replaced with [redacted].
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param([AllowNull()][string[]]$Arguments, [Parameter(Mandatory)][string]$PackDir)

    $usage = 'Usage: axi.ps1 http <moduleId> <GET|POST|PATCH> <url> <secret|-> [<body base64>]'
    $res = { param($code, $out, $err) [pscustomobject]@{ ExitCode = $code; Stdout = $out; Stderr = $err; NoNewline = $false } }
    $answer = { param($obj) & $res 0 ($obj | ConvertTo-Json -Compress) '' }
    $list = @($Arguments | Where-Object { $null -ne $_ })
    if ($list.Count -lt 4 -or $list.Count -gt 5) { return & $res 2 '' $usage }
    $moduleId, $method, $url, $secret = $list[0..3]
    $bodyB64 = if ($list.Count -eq 5) { $list[4] } else { $null }
    if ($script:HttpMethods -cnotcontains $method) { return & $res 2 '' "axi http: method must be one of $($script:HttpMethods -join ', ')." }
    if ($null -ne $bodyB64 -and $method -ceq 'GET') { return & $res 2 '' 'axi http: GET takes no body.' }

    $config = Get-AxiNativeHttpConfig -ModulesDir (Join-Path $PackDir 'modules') -ModuleId $moduleId
    if ($null -eq $config) { return & $answer ([ordered]@{ status = 0; error = 'forbidden_origin' }) }
    $uri = $null
    if (-not [Uri]::TryCreate($url, [UriKind]::Absolute, [ref]$uri) -or $uri.UserInfo -ne '') {
        return & $answer ([ordered]@{ status = 0; error = 'forbidden_origin' })
    }
    $origin = $uri.GetLeftPart([UriPartial]::Authority)
    $target = $url.Substring([Math]::Min($url.Length, $origin.Length))
    if ($config.Origins -cnotcontains $origin -or $target -cnotmatch $script:HttpTargetPattern) {
        return & $answer ([ordered]@{ status = 0; error = 'forbidden_origin' })
    }

    $body = $null
    if ($null -ne $bodyB64) {
        if ($bodyB64.Length -gt $script:HttpBodyMax) { return & $answer ([ordered]@{ status = 0; error = 'too_large' }) }
        try { $body = (New-Object Text.UTF8Encoding($false, $true)).GetString([Convert]::FromBase64String($bodyB64)) }
        catch { return & $res 2 '' 'axi http: the body must be base64 of UTF-8 JSON.' }
    }

    $token = $null
    if ($secret -cne '-') {
        if ($config.Secrets -cnotcontains $secret) { return & $answer ([ordered]@{ status = 0; error = 'forbidden_secret' }) }
        $files = if ($config.SecretFiles.ContainsKey($secret)) { $config.SecretFiles[$secret] } else { @() }
        try { $token = Get-AxiHttpToken -Name $secret -File $files }
        catch { $token = $null }
        if (-not $token) { return & $answer ([ordered]@{ status = 0; error = 'secret_missing' }) }
    }

    $r = Invoke-AxiHttpRequest -Method $method -Url $url -Token $token -Body $body
    if ($r.Status -eq 0) { return & $answer ([ordered]@{ status = 0; error = $r.Error }) }
    $text = [string]$r.Body
    if ($token) { $text = $text.Replace($token, '[redacted]') }
    & $answer ([ordered]@{ status = $r.Status; body = $text })
}

Export-ModuleMember -Function Get-AxiNativeHttpConfig, Get-AxiHttpToken, Invoke-AxiHttpRequest, Invoke-AxiHttpCommand
