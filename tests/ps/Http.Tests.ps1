#Requires -Version 5.1

BeforeAll {
    $script:RepoRoot = Convert-Path (Join-Path (Join-Path $PSScriptRoot '..') '..')
    # Pester's Mock needs a single loaded copy of AxiHttp: AxiBar (which imports it too) is only loaded by the
    # last two blocks, which mock nothing.
    Remove-Module AxiBar, AxiHttp, AxiSecrets, AxiToast -Force -ErrorAction SilentlyContinue
    Import-Module (Join-Path (Join-Path $script:RepoRoot 'bin') 'AxiHttp.psm1') -Force
    $script:Utf8 = New-Object Text.UTF8Encoding $false
    $script:Origin = 'http://127.0.0.1:3876'
    $script:B64 = { param($text) [Convert]::ToBase64String($script:Utf8.GetBytes($text)) }

    function script:New-HttpPack {
        param([string]$Json)
        $dir = Join-Path $TestDrive ('pack' + [guid]::NewGuid().ToString('N').Substring(0, 8))
        $m = Join-Path (Join-Path $dir 'modules') 'sp-tasks'
        New-Item -ItemType Directory -Force -Path $m | Out-Null
        if ($Json) { [IO.File]::WriteAllText((Join-Path $m 'manifest.json'), $Json, $script:Utf8) }
        $dir
    }

    $script:Manifest = @'
{
  "id": "sp-tasks",
  "permissions": {
    "http": ["http://127.0.0.1:3876"],
    "httpNative": ["http://127.0.0.1:3876"],
    "secrets": ["sp-api-token"],
    "secretFiles": { "sp-api-token": ["%AXI_TEST_DIR%\\missing-token", "%AXI_TEST_DIR%\\token"] }
  }
}
'@

    # One-shot HTTP server on a free loopback port: returns the raw request it received.
    function script:Start-OneShotServer {
        param([string]$Reply)
        $listener = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Loopback, 0)
        $listener.Start()
        $ps = [powershell]::Create().AddScript({
                param($l, $r)
                # Never block the run: give up if no client connects within 5 s.
                $deadline = [DateTime]::UtcNow.AddSeconds(5)
                while (-not $l.Pending()) {
                    if ([DateTime]::UtcNow -gt $deadline) { $l.Stop(); return '' }
                    Start-Sleep -Milliseconds 20
                }
                $client = $l.AcceptTcpClient()
                try {
                    $stream = $client.GetStream()
                    $stream.ReadTimeout = 3000
                    $buf = New-Object byte[] 65536
                    $text = ''
                    do {
                        $n = $stream.Read($buf, 0, $buf.Length)
                        $text += [Text.Encoding]::UTF8.GetString($buf, 0, $n)
                        $headEnd = $text.IndexOf("`r`n`r`n")
                        $need = 0
                        if ($headEnd -ge 0 -and $text -match '(?im)^Content-Length:\s*(\d+)') { $need = [int]$Matches[1] }
                    } while ($n -gt 0 -and ($headEnd -lt 0 -or $text.Length - $headEnd - 4 -lt $need))
                    $out = [Text.Encoding]::UTF8.GetBytes($r)
                    $stream.Write($out, 0, $out.Length)
                    $stream.Flush()
                    $text
                }
                finally { $client.Close(); $l.Stop() }
            }).AddArgument($listener).AddArgument($Reply)
        [pscustomobject]@{ Port = $listener.LocalEndpoint.Port; Ps = $ps; Handle = $ps.BeginInvoke() }
    }

    function script:Stop-OneShotServer {
        param($Server)
        try { [string](@($Server.Ps.EndInvoke($Server.Handle)) -join '') } finally { $Server.Ps.Dispose() }
    }

    function script:New-Reply {
        param([int]$Code, [string]$Reason, [string]$Body)
        $len = $script:Utf8.GetByteCount($Body)
        "HTTP/1.1 $Code $Reason`r`nContent-Type: application/json`r`nContent-Length: $len`r`nConnection: close`r`n`r`n$Body"
    }
}

Describe 'Get-AxiNativeHttpConfig' {
    It 'reads origins, secrets and token files of the module' {
        $pack = New-HttpPack $script:Manifest
        $c = Get-AxiNativeHttpConfig -ModulesDir (Join-Path $pack 'modules') -ModuleId 'sp-tasks'
        $c.Origins | Should -Be @($script:Origin)
        $c.Secrets | Should -Be @('sp-api-token')
        $c.SecretFiles['sp-api-token'].Count | Should -Be 2
    }

    It 'returns null for <Label>' -ForEach @(
        @{ Label = 'a missing manifest'; Json = ''; Id = 'sp-tasks' }
        @{ Label = 'a bad id'; Json = '{"id":"sp-tasks"}'; Id = '../x' }
        @{ Label = 'an id that is not the folder'; Json = '{"id":"other","permissions":{"http":["http://127.0.0.1:3876"],"httpNative":["http://127.0.0.1:3876"]}}'; Id = 'sp-tasks' }
        @{ Label = 'a native origin missing from http'; Json = '{"id":"sp-tasks","permissions":{"http":[],"httpNative":["http://127.0.0.1:3876"]}}'; Id = 'sp-tasks' }
        @{ Label = 'invalid JSON'; Json = '{'; Id = 'sp-tasks' }
        @{ Label = 'no permissions'; Json = '{"id":"sp-tasks"}'; Id = 'sp-tasks' }
    ) {
        $pack = New-HttpPack $Json
        Get-AxiNativeHttpConfig -ModulesDir (Join-Path $pack 'modules') -ModuleId $Id | Should -BeNullOrEmpty
    }

    It 'ignores token files of undeclared secrets' {
        $json = '{"id":"sp-tasks","permissions":{"http":["http://127.0.0.1:3876"],"httpNative":["http://127.0.0.1:3876"],"secrets":[],"secretFiles":{"x":["C:\\t"]}}}'
        $pack = New-HttpPack $json
        (Get-AxiNativeHttpConfig -ModulesDir (Join-Path $pack 'modules') -ModuleId 'sp-tasks').SecretFiles.Count | Should -Be 0
    }
}

Describe 'Get-AxiHttpToken' {
    BeforeEach {
        $env:AXI_TEST_DIR = Join-Path $TestDrive ('t' + [guid]::NewGuid().ToString('N').Substring(0, 8))
        New-Item -ItemType Directory -Force -Path $env:AXI_TEST_DIR | Out-Null
        Mock -ModuleName AxiHttp Get-AxiSecret { 'from-credential-manager' }
    }
    AfterEach { Remove-Item Env:AXI_TEST_DIR -ErrorAction SilentlyContinue }

    It 'reads the first existing file, trimmed, with %VARS% expanded' {
        [IO.File]::WriteAllText((Join-Path $env:AXI_TEST_DIR 'token'), "abc123`r`n")
        Get-AxiHttpToken -Name 'sp-api-token' -File @('%AXI_TEST_DIR%\missing-token', '%AXI_TEST_DIR%\token') | Should -BeExactly 'abc123'
        Should -Invoke -ModuleName AxiHttp Get-AxiSecret -Times 0
    }

    It 'falls back to the Credential Manager when no file has a token' {
        [IO.File]::WriteAllText((Join-Path $env:AXI_TEST_DIR 'empty'), '  ')
        Get-AxiHttpToken -Name 'sp-api-token' -File @('%AXI_TEST_DIR%\empty', 'relative\token') | Should -BeExactly 'from-credential-manager'
    }

    It 'skips files that are too big to be a token' {
        [IO.File]::WriteAllText((Join-Path $env:AXI_TEST_DIR 'big'), ('x' * 5000))
        Get-AxiHttpToken -Name 'sp-api-token' -File @('%AXI_TEST_DIR%\big') | Should -BeExactly 'from-credential-manager'
    }
}

Describe 'Invoke-AxiHttpCommand' {
    BeforeAll {
        $script:Pack = New-HttpPack $script:Manifest
        $script:Run = { param([string[]]$A) Invoke-AxiHttpCommand -Arguments $A -PackDir $script:Pack }
        $script:Json = { param($r) $r.ExitCode | Should -Be 0; $r.Stdout | ConvertFrom-Json }
    }
    BeforeEach {
        Mock -ModuleName AxiHttp Get-AxiHttpToken { 'tok-secret-1' }
        Mock -ModuleName AxiHttp Invoke-AxiHttpRequest { [pscustomobject]@{ Status = 200; Body = '{"ok":true,"data":[]}'; Error = $null } }
    }

    It 'rejects bad usage with exit 2: <Label>' -ForEach @(
        @{ Label = 'too few'; A = @('sp-tasks', 'GET', 'http://127.0.0.1:3876/tasks') }
        @{ Label = 'too many'; A = @('sp-tasks', 'GET', 'http://127.0.0.1:3876/tasks', '-', 'e30=', 'x') }
        @{ Label = 'lowercase method'; A = @('sp-tasks', 'get', 'http://127.0.0.1:3876/tasks', '-') }
        @{ Label = 'DELETE'; A = @('sp-tasks', 'DELETE', 'http://127.0.0.1:3876/tasks/a', '-') }
        @{ Label = 'GET with a body'; A = @('sp-tasks', 'GET', 'http://127.0.0.1:3876/tasks', '-', 'e30=') }
        @{ Label = 'body that is not base64'; A = @('sp-tasks', 'PATCH', 'http://127.0.0.1:3876/tasks/a', '-', '%%%') }
    ) {
        $r = & $script:Run $A
        $r.ExitCode | Should -Be 2
        $r.Stdout | Should -BeNullOrEmpty
        Should -Invoke -ModuleName AxiHttp Invoke-AxiHttpRequest -Times 0
    }

    It 'answers forbidden_origin for <Label>' -ForEach @(
        @{ Label = 'another port'; Url = 'http://127.0.0.1:8317/x'; Id = 'sp-tasks' }
        @{ Label = 'another host'; Url = 'http://localhost:3876/tasks'; Id = 'sp-tasks' }
        @{ Label = 'user info'; Url = 'http://u:p@127.0.0.1:3876/tasks'; Id = 'sp-tasks' }
        @{ Label = 'a quote in the target'; Url = "http://127.0.0.1:3876/tasks?q='x'"; Id = 'sp-tasks' }
        @{ Label = 'not a url'; Url = 'tasks'; Id = 'sp-tasks' }
        @{ Label = 'an unknown module'; Url = 'http://127.0.0.1:3876/tasks'; Id = 'nope' }
    ) {
        $o = & $script:Json (& $script:Run @($Id, 'GET', $Url, '-'))
        $o.status | Should -Be 0
        $o.error | Should -BeExactly 'forbidden_origin'
        Should -Invoke -ModuleName AxiHttp Invoke-AxiHttpRequest -Times 0
    }

    It 'answers forbidden_secret for an undeclared secret' {
        $o = & $script:Json (& $script:Run @('sp-tasks', 'GET', 'http://127.0.0.1:3876/tasks', 'cpa-management-key'))
        $o.error | Should -BeExactly 'forbidden_secret'
    }

    It 'answers secret_missing when there is no token' {
        Mock -ModuleName AxiHttp Get-AxiHttpToken { $null }
        $o = & $script:Json (& $script:Run @('sp-tasks', 'GET', 'http://127.0.0.1:3876/tasks', 'sp-api-token'))
        $o.error | Should -BeExactly 'secret_missing'
        Should -Invoke -ModuleName AxiHttp Invoke-AxiHttpRequest -Times 0
    }

    It 'answers too_large for a body over the cap' {
        $o = & $script:Json (& $script:Run @('sp-tasks', 'PATCH', 'http://127.0.0.1:3876/tasks/a', '-', ('A' * 8004)))
        $o.error | Should -BeExactly 'too_large'
    }

    It 'sends the request with the token and the decoded body' {
        $body = & $script:B64 '{"isDone":true}'
        $o = & $script:Json (& $script:Run @('sp-tasks', 'PATCH', 'http://127.0.0.1:3876/tasks/abc_-1', 'sp-api-token', $body))
        $o.status | Should -Be 200
        $o.body | Should -BeExactly '{"ok":true,"data":[]}'
        Should -Invoke -ModuleName AxiHttp Invoke-AxiHttpRequest -Times 1 -ParameterFilter {
            $Method -ceq 'PATCH' -and $Url -ceq 'http://127.0.0.1:3876/tasks/abc_-1' -and $Token -ceq 'tok-secret-1' -and $Body -ceq '{"isDone":true}'
        }
        Should -Invoke -ModuleName AxiHttp Get-AxiHttpToken -Times 1 -ParameterFilter { $Name -ceq 'sp-api-token' -and @($File).Count -eq 2 }
    }

    It 'sends no token with "-"' {
        & $script:Run @('sp-tasks', 'GET', 'http://127.0.0.1:3876/health', '-') | Out-Null
        Should -Invoke -ModuleName AxiHttp Get-AxiHttpToken -Times 0
        Should -Invoke -ModuleName AxiHttp Invoke-AxiHttpRequest -Times 1 -ParameterFilter { -not $Token }
    }

    It 'redacts a token echoed in the body' {
        Mock -ModuleName AxiHttp Invoke-AxiHttpRequest { [pscustomobject]@{ Status = 401; Body = 'bad tok-secret-1 here'; Error = $null } }
        $r = & $script:Run @('sp-tasks', 'GET', 'http://127.0.0.1:3876/status', 'sp-api-token')
        $r.Stdout | Should -Not -Match 'tok-secret-1'
        (& $script:Json $r).body | Should -BeExactly 'bad [redacted] here'
    }

    It 'passes transport errors through' {
        Mock -ModuleName AxiHttp Invoke-AxiHttpRequest { [pscustomobject]@{ Status = 0; Body = $null; Error = 'timeout' } }
        $o = & $script:Json (& $script:Run @('sp-tasks', 'GET', 'http://127.0.0.1:3876/tasks?tagId=TODAY', '-'))
        $o.status | Should -Be 0
        $o.error | Should -BeExactly 'timeout'
    }
}

Describe 'Invoke-AxiHttpRequest (loopback server)' {
    It 'sends the token, no Origin, and reads an error body' {
        $server = Start-OneShotServer (New-Reply 403 'Forbidden' '{"ok":false,"error":{"code":"FORBIDDEN"}}')
        $r = Invoke-AxiHttpRequest -Method GET -Url "http://127.0.0.1:$($server.Port)/tasks?tagId=TODAY" -Token 'tok-1' -Body $null
        $raw = Stop-OneShotServer $server
        $r.Status | Should -Be 403
        $r.Body | Should -BeExactly '{"ok":false,"error":{"code":"FORBIDDEN"}}'
        $raw | Should -Match '^GET /tasks\?tagId=TODAY HTTP/1\.1'
        $raw | Should -Match '(?m)^Authorization: Bearer tok-1\r$'
        $raw | Should -Not -Match '(?im)^Origin:'
        $raw | Should -Not -Match '(?im)^Expect:'
    }

    It 'sends a JSON body with PATCH' {
        $server = Start-OneShotServer (New-Reply 200 'OK' '{"ok":true}')
        $r = Invoke-AxiHttpRequest -Method PATCH -Url "http://127.0.0.1:$($server.Port)/tasks/a" -Token $null -Body '{"timeEstimate":1200000}'
        $raw = Stop-OneShotServer $server
        $r.Status | Should -Be 200
        $raw | Should -Match '^PATCH /tasks/a HTTP/1\.1'
        $raw | Should -Match '(?m)^Content-Type: application/json\r$'
        $raw | Should -Not -Match '(?im)^Authorization:'
        $raw | Should -Match '\{"timeEstimate":1200000\}$'
    }

    It 'answers timeout when the server never replies' {
        $l = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Loopback, 0)
        $l.Start()
        try {
            $r = Invoke-AxiHttpRequest -Method GET -Url "http://127.0.0.1:$($l.LocalEndpoint.Port)/slow" -Token $null -Body $null -TimeoutMs 500
        }
        finally { $l.Stop() }
        $r.Status | Should -Be 0
        $r.Error | Should -BeExactly 'timeout'
    }

    It 'answers network when nothing listens' {
        $l = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::Loopback, 0)
        $l.Start(); $port = $l.LocalEndpoint.Port; $l.Stop()
        $r = Invoke-AxiHttpRequest -Method GET -Url "http://127.0.0.1:$port/health" -Token $null -Body $null -TimeoutMs 3000
        $r.Status | Should -Be 0
        $r.Error | Should -BeExactly 'network'
    }
}

Describe 'sync rules for native HTTP' {
    BeforeAll {
        Import-Module (Join-Path (Join-Path $script:RepoRoot 'bin') 'AxiBar.psm1') -Force
        $script:SyncPack = New-HttpPack $script:Manifest
        $script:Perm = Get-AxiModulePermission -ModulesDir (Join-Path $script:SyncPack 'modules')
        $rules = Get-AxiCoreRule -PackDir 'C:\pack' -SecretName $script:Perm.Secrets -Toast $false -NativeHttp $script:Perm.NativeHttp
        $script:HttpRule = @($rules | Where-Object { $_.argsRegex -match ' http ' })
        $script:Head = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File C:\pack\bin\axi.ps1 http '
    }

    It 'lists the module, its origin and its secrets' {
        $script:Perm.NativeHttp.Count | Should -Be 1
        $script:Perm.NativeHttp[0].Id | Should -BeExactly 'sp-tasks'
        $script:HttpRule.Count | Should -Be 1
        $script:HttpRule[0].program | Should -BeExactly 'powershell'
    }

    It 'matches <Label>' -ForEach @(
        @{ Label = 'a GET with the secret'; A = 'sp-tasks GET http://127.0.0.1:3876/tasks?tagId=TODAY sp-api-token' }
        @{ Label = 'a GET without token'; A = 'sp-tasks GET http://127.0.0.1:3876/health -' }
        @{ Label = 'a PATCH with a body'; A = 'sp-tasks PATCH http://127.0.0.1:3876/tasks/a_B-9 sp-api-token eyJpc0RvbmUiOnRydWV9' }
    ) {
        ($script:Head + $A) | Should -Match $script:HttpRule[0].argsRegex
    }

    It 'rejects <Label>' -ForEach @(
        @{ Label = 'another module'; A = 'other GET http://127.0.0.1:3876/tasks -' }
        @{ Label = 'another origin'; A = 'sp-tasks GET http://127.0.0.1:8317/tasks -' }
        @{ Label = 'DELETE'; A = 'sp-tasks DELETE http://127.0.0.1:3876/tasks/a -' }
        @{ Label = 'another secret'; A = 'sp-tasks GET http://127.0.0.1:3876/tasks cpa-management-key' }
        @{ Label = 'an injected argument'; A = 'sp-tasks GET http://127.0.0.1:3876/tasks - ; whoami' }
        @{ Label = 'a space in the target'; A = 'sp-tasks GET http://127.0.0.1:3876/a b -' }
    ) {
        ($script:Head + $A) | Should -Not -Match $script:HttpRule[0].argsRegex
    }

    It 'warns and skips a native origin that is not in permissions.http' {
        $pack = New-HttpPack '{"id":"sp-tasks","permissions":{"http":[],"httpNative":["http://127.0.0.1:3876"]}}'
        $p = Get-AxiModulePermission -ModulesDir (Join-Path $pack 'modules')
        $p.NativeHttp.Count | Should -Be 0
        $p.Warnings | Should -Match 'httpNative'
    }
}

Describe 'axi.ps1 http dispatch' {
    BeforeAll { Import-Module (Join-Path (Join-Path $script:RepoRoot 'bin') 'AxiBar.psm1') -Force }

    It 'routes the subcommand and lists it in the help' {
        (Invoke-AxiCommand -Command 'http' -Arguments @()).ExitCode | Should -Be 2
        (Invoke-AxiCommand -Command 'help').Stdout | Should -Match 'http <moduleId>'
    }
}
