#Requires -Version 5.1

BeforeDiscovery {
    $fixturePath = Join-Path (Join-Path (Join-Path $PSScriptRoot '..') 'fixtures') 'exec-templates.json'
    $raw = [IO.File]::ReadAllText($fixturePath, (New-Object Text.UTF8Encoding $false))
    $script:FixtureCases = @(
        $parsed = $raw | ConvertFrom-Json
        foreach ($case in $parsed) {
            @{ Case = $case; Name = $case.name }
        }
    )
}

BeforeAll {
    $script:RepoRoot = Convert-Path (Join-Path (Join-Path $PSScriptRoot '..') '..')
    Import-Module (Join-Path (Join-Path $script:RepoRoot 'bin') 'AxiBar.psm1') -Force
    $script:Utf8 = New-Object Text.UTF8Encoding $false
    $script:BaseText = [IO.File]::ReadAllText((Join-Path $script:RepoRoot 'zpack.base.json'), $script:Utf8)
    $script:PackCounter = 0

    function script:New-TestPack {
        param([string[]]$RealModules = @('gpu-temp', 'hello'), [switch]$NoBase)
        $script:PackCounter++
        $dir = Join-Path $TestDrive "pack$($script:PackCounter)"
        New-Item -ItemType Directory -Force -Path (Join-Path $dir 'modules') | Out-Null
        if (-not $NoBase) {
            [IO.File]::WriteAllText((Join-Path $dir 'zpack.base.json'), $script:BaseText, $script:Utf8)
        }
        foreach ($m in $RealModules) {
            Add-TestModule -PackDir $dir -Dir $m -Json ([IO.File]::ReadAllText((Join-Path $script:RepoRoot "modules/$m/manifest.json"), $script:Utf8))
        }
        $dir
    }

    # The base with the generic settings-write DIR slot replaced by <pack>\user, as sync does.
    function script:Lock-Base {
        param($Base, [string]$PackDir)
        $copy = $Base | ConvertTo-Json -Depth 32 | ConvertFrom-Json
        foreach ($w in @($copy.widgets)) {
            if (@($w.privileges.shellCommands).Count -gt 0) {
                $w.privileges.shellCommands = Lock-AxiSettingsWriteRule -Rule @($w.privileges.shellCommands) -PackDir $PackDir
            }
        }
        $copy
    }

    function script:Add-TestModule {
        param([string]$PackDir, [string]$Dir, [string]$Json)
        $d = Join-Path (Join-Path $PackDir 'modules') $Dir
        New-Item -ItemType Directory -Force -Path $d | Out-Null
        [IO.File]::WriteAllText((Join-Path $d 'manifest.json'), $Json, $script:Utf8)
    }

    function script:Read-Pack {
        param([string]$PackDir)
        [IO.File]::ReadAllText((Join-Path $PackDir 'zpack.json'), $script:Utf8) | ConvertFrom-Json
    }

    function script:Get-WidgetRule {
        param($Pack, [string]$Widget)
        $w = @($Pack.widgets) | Where-Object { $_.name -eq $Widget }
        , @(@($w.privileges.shellCommands) | ForEach-Object { "$($_.program)|$($_.argsRegex)" })
    }

    function script:New-ScriptManifest {
        param([string]$Id, [string]$ShellJson, [string]$ExecsJson = '{}')
        @"
{
  "id": "$Id", "name": "T", "version": "0.1.0", "apiVersion": 1, "kind": "script", "slot": "right",
  "execs": $ExecsJson,
  "permissions": { "shell": $ShellJson }
}
"@
    }
}

Describe 'ConvertTo-AxiArgsRegex fixture parity' {
    It 'has enough fixture cases to make the parity checks meaningful' {
        $raw = [IO.File]::ReadAllText((Join-Path (Join-Path (Join-Path $PSScriptRoot '..') 'fixtures') 'exec-templates.json'), $script:Utf8)
        $parsed = $raw | ConvertFrom-Json
        $count = 0
        foreach ($case in $parsed) { $count++ }
        $count | Should -BeGreaterOrEqual 8
    }

    It 'produces the fixture argsRegex for <Name>' -ForEach $script:FixtureCases {
        ConvertTo-AxiArgsRegex -Exec $Case.exec | Should -BeExactly $Case.argsRegex
    }

    It 'matches every accepted argument vector of <Name>' -ForEach $script:FixtureCases {
        $regex = ConvertTo-AxiArgsRegex -Exec $Case.exec
        foreach ($a in @($Case.accept)) {
            # `sent` = the args Zebar receives (after the PowerShell UTF-8 prefix); defaults to `args`.
            $sent = if ($a.PSObject.Properties['sent']) { @($a.sent) } else { @($a.args) }
            [regex]::IsMatch(($sent -join ' '), $regex) | Should -BeTrue
        }
    }

    It 'rejects every mustNotMatch string of <Name>' -ForEach $script:FixtureCases {
        $regex = ConvertTo-AxiArgsRegex -Exec $Case.exec
        foreach ($s in @($Case.mustNotMatch)) {
            [regex]::IsMatch([string]$s, $regex) | Should -BeFalse
        }
    }
}

Describe 'axi.ps1 sync with a PowerShell stream module' {
    It 'allows exactly the args Zebar receives for demo-stream (UTF-8 prefix included)' {
        $dir = New-TestPack -RealModules @('demo-stream')
        (Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)).ExitCode | Should -Be 0
        $manifest = [IO.File]::ReadAllText((Join-Path $script:RepoRoot 'modules/demo-stream/manifest.json'), $script:Utf8) | ConvertFrom-Json
        # Same string as POWERSHELL_UTF8_PREFIX in core/runtime/shell.ts (pinned by tests/scripts/ps-prefix.test.ts).
        $prefix = '[Console]::OutputEncoding=[Text.Encoding]::UTF8;'
        $args2 = @($manifest.command.args)
        $sent = @($args2[0], $args2[1], $args2[2], ($prefix + $args2[3]))
        $rules = Get-WidgetRule (Read-Pack $dir) 'bar'
        $line = @($rules) | Where-Object { $_ -like 'powershell|*' -and [regex]::IsMatch(($sent -join ' '), $_.Substring('powershell|'.Length)) }
        @($line).Count | Should -Be 1
        $plain = @($rules) | Where-Object { $_ -like 'powershell|*' -and [regex]::IsMatch(($args2 -join ' '), $_.Substring('powershell|'.Length)) }
        @($plain).Count | Should -Be 0
    }
}

Describe 'axi.ps1 sync' {
    It 'adds the module rules to bar, panel and sidebar after the base rules' {
        $dir = New-TestPack
        $base = $script:BaseText | ConvertFrom-Json
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 0
        $r.Stdout | Should -Be 'zpack.json updated: 2 module rule(s). Restart Zebar to apply (axi.ps1 sync -Restart).'
        $pack = Read-Pack $dir
        $gpu = 'nvidia-smi|^--query-gpu=temperature\.gpu --format=csv,noheader$'
        $hello = 'cmd|^/d /c echo Hello$'
        foreach ($name in 'bar', 'panel', 'sidebar') {
            $baseRules = Get-WidgetRule (Lock-Base $base $dir) $name
            $rules = Get-WidgetRule $pack $name
            $rules | Should -Be (@($baseRules) + @($gpu, $hello))
        }
    }

    It 'leaves settings and toggle equal to the base and keeps non-privilege fields' {
        $dir = New-TestPack
        $base = $script:BaseText | ConvertFrom-Json
        (Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)).ExitCode | Should -Be 0
        $pack = Read-Pack $dir
        $pack.name | Should -Be $base.name
        $pack.version | Should -Be $base.version
        @($pack.widgets).Count | Should -Be @($base.widgets).Count
        # settings only differs by its locked settings-write rule (see Core.Tests.ps1), so compare it against the locked base.
        $lockedBase = Lock-Base $base $dir
        foreach ($name in 'settings', 'toggle') {
            $a = (@($pack.widgets) | Where-Object { $_.name -eq $name }) | ConvertTo-Json -Depth 20
            $b = (@($lockedBase.widgets) | Where-Object { $_.name -eq $name }) | ConvertTo-Json -Depth 20
            $a | Should -BeExactly $b
        }
        foreach ($w in @($base.widgets)) {
            $o = @($pack.widgets) | Where-Object { $_.name -eq $w.name }
            ($o.includeFiles -join ',') | Should -Be ($w.includeFiles -join ',')
            @($o.presets).Count | Should -Be @($w.presets).Count
        }
    }

    It 'writes UTF-8 without BOM, valid JSON with arrays kept as arrays' {
        $dir = New-TestPack
        Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir) | Out-Null
        $bytes = [IO.File]::ReadAllBytes((Join-Path $dir 'zpack.json'))
        ($bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB) | Should -BeFalse
        $text = $script:Utf8.GetString($bytes)
        { $text | ConvertFrom-Json } | Should -Not -Throw
        $text | Should -Match '"previewImages":\s*\[\s*\]'
        $text | Should -Match '"rules":\s*\[\s*\]'
        $text | Should -Match '"shellCommands":\s*\[\s*\]'
    }

    It 'a second run reports unchanged and does not rewrite the file' {
        $dir = New-TestPack
        Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir) | Out-Null
        $path = Join-Path $dir 'zpack.json'
        $before = (Get-Item $path).LastWriteTimeUtc
        Start-Sleep -Milliseconds 150
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 0
        $r.Stdout | Should -Be 'zpack.json unchanged.'
        (Get-Item $path).LastWriteTimeUtc | Should -Be $before
        @(Get-ChildItem $dir -Filter '*.tmp').Count | Should -Be 0
    }

    It 'replaces an existing zpack.json whose content changed' {
        $dir = New-TestPack
        $path = Join-Path $dir 'zpack.json'
        [IO.File]::WriteAllText($path, '{"name":"axi-bar"}', $script:Utf8)
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.Stderr | Should -BeNullOrEmpty
        $r.ExitCode | Should -Be 0
        $r.Stdout | Should -Match '^zpack\.json updated'
        (Get-WidgetRule -Pack (Read-Pack $dir) -Widget 'bar') | Should -Contain 'cmd|^/d /c echo Hello$'
        @(Get-ChildItem $dir -Filter '*.tmp').Count | Should -Be 0
    }

    It 'skips a manifest with invalid JSON, a missing id or a bad id, and keeps the others' {
        $dir = New-TestPack
        Add-TestModule -PackDir $dir -Dir 'aaa-broken' -Json '{ not json'
        Add-TestModule -PackDir $dir -Dir 'aab-noid' -Json '{ "name": "x" }'
        Add-TestModule -PackDir $dir -Dir 'aac-badid' -Json '{ "id": "Bad_Id" }'
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 0
        $r.Stderr | Should -Match 'axi sync: skipping aaa-broken: '
        $r.Stderr | Should -Match 'axi sync: skipping aab-noid: '
        $r.Stderr | Should -Match 'axi sync: skipping aac-badid: '
        $r.Stdout | Should -Match '2 module rule'
        (Get-WidgetRule (Read-Pack $dir) 'bar') | Should -Contain 'cmd|^/d /c echo Hello$'
    }

    It 'skips only the command whose program is not in permissions.shell' {
        $dir = New-TestPack @()
        $execs = '{ "ok": { "program": "tool", "args": ["a"] }, "evil": { "program": "other", "args": ["b"] } }'
        Add-TestModule -PackDir $dir -Dir 'mod-a' -Json (New-ScriptManifest -Id 'mod-a' -ShellJson '["tool"]' -ExecsJson $execs)
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 0
        $r.Stderr | Should -Match 'axi sync: skipping mod-a exec evil: '
        $rules = Get-WidgetRule (Read-Pack $dir) 'bar'
        $rules | Should -Contain 'tool|^a$'
        ($rules -join "`n") | Should -Not -Match 'other\|'
    }

    It 'skips a program that does not match the program pattern' {
        $dir = New-TestPack @()
        $execs = '{ "bad": { "program": "a b", "args": [] } }'
        Add-TestModule -PackDir $dir -Dir 'mod-a' -Json (New-ScriptManifest -Id 'mod-a' -ShellJson '["a b"]' -ExecsJson $execs)
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.Stderr | Should -Match 'skipping mod-a exec bad: '
        $r.Stdout | Should -Match '0 module rule'
    }

    It 'builds a templated rule and skips inconsistent templates' {
        $dir = New-TestPack @()
        $execs = @'
{
  "good": { "program": "tool", "argsTemplate": ["--n={n}", "{m}"], "params": { "n": { "type": "integer" }, "m": { "type": "enum", "enum": ["a.b", "c"] } } },
  "undeclared": { "program": "tool", "argsTemplate": ["{x}"], "params": {} },
  "unused": { "program": "tool", "argsTemplate": ["a"], "params": { "p": { "type": "boolean" } } },
  "nomax": { "program": "tool", "argsTemplate": ["{s}"], "params": { "s": { "type": "string" } } },
  "bigb64": { "program": "tool", "argsTemplate": ["{s}"], "params": { "s": { "type": "base64", "maxLength": 8001 } } },
  "badtype": { "program": "tool", "argsTemplate": ["{s}"], "params": { "s": { "type": "regex" } } },
  "badenum": { "program": "tool", "argsTemplate": ["{s}"], "params": { "s": { "type": "enum", "enum": ["a;b"] } } }
}
'@
        Add-TestModule -PackDir $dir -Dir 'mod-a' -Json (New-ScriptManifest -Id 'mod-a' -ShellJson '["tool"]' -ExecsJson $execs)
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 0
        foreach ($id in 'undeclared', 'unused', 'nomax', 'bigb64', 'badtype', 'badenum') {
            $r.Stderr | Should -Match "skipping mod-a exec $id`: "
        }
        $r.Stderr | Should -Not -Match 'exec good'
        $r.Stdout | Should -Match '1 module rule'
        (Get-WidgetRule (Read-Pack $dir) 'bar') | Should -Contain 'tool|^--n=-?[0-9]{1,10} (?:a\.b|c)$'
    }

    It 'skips base64 params with a maxLength below 4 (invalid regex range)' {
        $dir = New-TestPack @()
        $execs = @'
{
  "tiny": { "program": "tool", "argsTemplate": ["{s}"], "params": { "s": { "type": "base64", "maxLength": 3 } } },
  "ok": { "program": "tool", "argsTemplate": ["{s}"], "params": { "s": { "type": "base64", "maxLength": 4 } } }
}
'@
        Add-TestModule -PackDir $dir -Dir 'mod-a' -Json (New-ScriptManifest -Id 'mod-a' -ShellJson '["tool"]' -ExecsJson $execs)
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 0
        $r.Stderr | Should -Match 'skipping mod-a exec tiny: '
        $r.Stderr | Should -Not -Match 'exec ok'
        $r.Stdout | Should -Match '1 module rule'
        (Get-WidgetRule (Read-Pack $dir) 'bar') | Should -Contain 'tool|^[A-Za-z0-9+/=]{4,4}$'
    }

    It 'treats manifest data case-sensitively' {
        $dir = New-TestPack @()
        $execs = @'
{
  "upper": { "program": "tool", "argsTemplate": ["{s}"], "params": { "s": { "type": "STRING", "maxLength": 5 } } },
  "placeholder": { "program": "tool", "argsTemplate": ["{Name}"], "params": { "name": { "type": "boolean" } } },
  "program": { "program": "Cmd", "args": ["a"] },
  "keycase": { "program": "tool", "Args": ["a"] },
  "good": { "program": "cmd", "args": ["b"] }
}
'@
        Add-TestModule -PackDir $dir -Dir 'mod-a' -Json (New-ScriptManifest -Id 'mod-a' -ShellJson '["cmd", "tool"]' -ExecsJson $execs)
        Add-TestModule -PackDir $dir -Dir 'mod-b' -Json (New-ScriptManifest -Id 'mod-b' -ShellJson '["cmd"]' -ExecsJson '{ "p": { "program": "Cmd", "args": ["a"] } }')
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 0
        foreach ($id in 'upper', 'placeholder', 'keycase') { $r.Stderr | Should -Match "skipping mod-a exec $id`: " }
        $r.Stderr | Should -Match 'skipping mod-b exec p: .*permissions\.shell'
        $r.Stdout | Should -Match '1 module rule'
        (Get-WidgetRule (Read-Pack $dir) 'bar') | Should -Contain 'cmd|^b$'
    }

    It 'does not de-duplicate rules that differ only by case' {
        $dir = New-TestPack @()
        Add-TestModule -PackDir $dir -Dir 'mod-a' -Json (New-ScriptManifest -Id 'mod-a' -ShellJson '["tool", "Tool"]' -ExecsJson '{ "x": { "program": "tool", "args": ["a"] }, "y": { "program": "Tool", "args": ["a"] } }')
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.Stdout | Should -Match '2 module rule'
    }

    It 'skips a module whose execs is a string or whose params is an array, and keeps the others' {
        $dir = New-TestPack @()
        Add-TestModule -PackDir $dir -Dir 'aaa-str' -Json (New-ScriptManifest -Id 'aaa-str' -ShellJson '["tool"]' -ExecsJson '"oops"')
        Add-TestModule -PackDir $dir -Dir 'aab-arr' -Json (New-ScriptManifest -Id 'aab-arr' -ShellJson '["tool"]' -ExecsJson '{ "x": { "program": "tool", "argsTemplate": ["{p}"], "params": [1, 2] } }')
        Add-TestModule -PackDir $dir -Dir 'zzz-ok' -Json (New-ScriptManifest -Id 'zzz-ok' -ShellJson '["tool"]' -ExecsJson '{ "x": { "program": "tool", "args": ["a"] } }')
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 0
        $r.Stderr | Should -Match 'aaa-str'
        $r.Stderr | Should -Match 'aab-arr'
        $r.Stdout | Should -Match '1 module rule'
    }

    It 'skips a module that throws while it is processed and keeps the others' {
        Mock Get-AxiExecRule { throw 'boom' } -ModuleName AxiBar -ParameterFilter { $Exec.program -ceq 'boomer' }
        $dir = New-TestPack @()
        Add-TestModule -PackDir $dir -Dir 'aaa-boom' -Json (New-ScriptManifest -Id 'aaa-boom' -ShellJson '["boomer", "tool"]' -ExecsJson '{ "ok": { "program": "tool", "args": ["z"] }, "x": { "program": "boomer", "args": [] } }')
        Add-TestModule -PackDir $dir -Dir 'zzz-ok' -Json (New-ScriptManifest -Id 'zzz-ok' -ShellJson '["tool"]' -ExecsJson '{ "x": { "program": "tool", "args": ["a"] } }')
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 0
        $r.Stderr | Should -Match 'axi sync: skipping aaa-boom: boom'
        $r.Stdout | Should -Match '1 module rule'
        $rules = Get-WidgetRule (Read-Pack $dir) 'bar'
        $rules | Should -Contain 'tool|^a$'
        $rules | Should -Not -Contain 'tool|^z$'
    }

    It 'an unexpected error exits 1 and leaves zpack.json untouched' {
        Mock Get-AxiModuleRule { throw 'kaput' } -ModuleName AxiBar
        $dir = New-TestPack
        [IO.File]::WriteAllText((Join-Path $dir 'zpack.json'), 'old', $script:Utf8)
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 1
        $r.Stderr | Should -Be 'axi sync: kaput'
        [IO.File]::ReadAllText((Join-Path $dir 'zpack.json')) | Should -Be 'old'
    }

    It 'skips an exec with both args and argsTemplate, or unknown keys' {
        $dir = New-TestPack @()
        $execs = @'
{
  "both": { "program": "tool", "args": ["a"], "argsTemplate": ["{p}"], "params": { "p": { "type": "boolean" } } },
  "extra": { "program": "tool", "args": ["a"], "cwd": "x" },
  "paramkey": { "program": "tool", "argsTemplate": ["{p}"], "params": { "p": { "type": "boolean", "min": 1 } } },
  "intkey": { "program": "tool", "argsTemplate": ["{p}"], "params": { "p": { "type": "integer", "maxLength": 4 } } },
  "argsnum": { "program": "tool", "args": [1] },
  "tplnum": { "program": "tool", "argsTemplate": [1], "params": {} },
  "int": { "program": "tool", "argsTemplate": ["{p}"], "params": { "p": { "type": "integer", "min": 1, "max": 9 } } }
}
'@
        Add-TestModule -PackDir $dir -Dir 'mod-a' -Json (New-ScriptManifest -Id 'mod-a' -ShellJson '["tool"]' -ExecsJson $execs)
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 0
        foreach ($id in 'both', 'extra', 'paramkey', 'intkey', 'argsnum', 'tplnum') { $r.Stderr | Should -Match "skipping mod-a exec $id`: " }
        $r.Stderr | Should -Not -Match 'exec int:'
        $r.Stdout | Should -Match '1 module rule'
    }

    It 'skips the commands of a module whose permissions.shell is a string' {
        $dir = New-TestPack @()
        Add-TestModule -PackDir $dir -Dir 'aaa-str' -Json (New-ScriptManifest -Id 'aaa-str' -ShellJson '"tool"' -ExecsJson '{ "x": { "program": "tool", "args": ["a"] } }')
        Add-TestModule -PackDir $dir -Dir 'zzz-ok' -Json (New-ScriptManifest -Id 'zzz-ok' -ShellJson '["tool"]' -ExecsJson '{ "x": { "program": "tool", "args": ["b"] } }')
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 0
        $r.Stderr | Should -Match 'skipping aaa-str: permissions\.shell must be an array of strings'
        $r.Stdout | Should -Match '1 module rule'
        $rules = Get-WidgetRule (Read-Pack $dir) 'bar'
        $rules | Should -Contain 'tool|^b$'
        $rules | Should -Not -Contain 'tool|^a$'
    }

    It 'validates the command keys like validate.ts' {
        $dir = New-TestPack @()
        $good = '{ "id": "mod-a", "permissions": { "shell": ["tool"] }, "command": { "program": "tool", "args": ["a"], "interval": 5000, "output": "json", "map": {} } }'
        $bad = '{ "id": "mod-b", "permissions": { "shell": ["tool"] }, "command": { "program": "tool", "args": ["b"], "argsTemplate": ["x"] } }'
        $unk = '{ "id": "mod-c", "permissions": { "shell": ["tool"] }, "command": { "program": "tool", "args": ["c"], "bogus": 1 } }'
        $str = '{ "id": "mod-d", "permissions": { "shell": ["tool"] }, "command": { "program": "tool", "args": "d" } }'
        Add-TestModule -PackDir $dir -Dir 'mod-a' -Json $good
        Add-TestModule -PackDir $dir -Dir 'mod-b' -Json $bad
        Add-TestModule -PackDir $dir -Dir 'mod-c' -Json $unk
        Add-TestModule -PackDir $dir -Dir 'mod-d' -Json $str
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.Stdout | Should -Match '1 module rule'
        foreach ($id in 'mod-b', 'mod-c', 'mod-d') { $r.Stderr | Should -Match "skipping $id command: " }
        (Get-WidgetRule (Read-Pack $dir) 'bar') | Should -Contain 'tool|^a$'
    }

    It 'de-duplicates identical rules across modules' {
        $dir = New-TestPack @()
        foreach ($id in 'mod-a', 'mod-b') {
            Add-TestModule -PackDir $dir -Dir $id -Json (New-ScriptManifest -Id $id -ShellJson '["tool"]' -ExecsJson '{ "x": { "program": "tool", "args": ["a"] } }')
        }
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.Stdout | Should -Match '1 module rule'
        @(Get-WidgetRule (Read-Pack $dir) 'panel' | Where-Object { $_ -eq 'tool|^a$' }).Count | Should -Be 1
    }

    It 'a missing base exits 1 and leaves zpack.json untouched' {
        $dir = New-TestPack -NoBase
        [IO.File]::WriteAllText((Join-Path $dir 'zpack.json'), 'old', $script:Utf8)
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 1
        $r.Stderr | Should -Match '^axi sync: '
        [IO.File]::ReadAllText((Join-Path $dir 'zpack.json')) | Should -Be 'old'
    }

    It 'an invalid base exits 1 and leaves zpack.json untouched' {
        $dir = New-TestPack
        [IO.File]::WriteAllText((Join-Path $dir 'zpack.base.json'), '{ nope', $script:Utf8)
        [IO.File]::WriteAllText((Join-Path $dir 'zpack.json'), 'old', $script:Utf8)
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 1
        $r.Stderr | Should -Match '^axi sync: '
        [IO.File]::ReadAllText((Join-Path $dir 'zpack.json')) | Should -Be 'old'
    }

    It 'an unknown argument exits 2' {
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('--bogus')
        $r.ExitCode | Should -Be 2
        $r.Stderr | Should -Match 'axi sync: unknown argument'
    }

    It '-PackDir without a value exits 2' {
        (Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir')).ExitCode | Should -Be 2
    }
}

Describe 'axi.ps1 sync -Restart' {
    BeforeEach {
        Mock Restart-AxiZebar {} -ModuleName AxiBar
    }

    It 'calls Restart-AxiZebar once after a successful sync' {
        $dir = New-TestPack
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir, '-Restart')
        $r.ExitCode | Should -Be 0
        Should -Invoke Restart-AxiZebar -ModuleName AxiBar -Times 1 -Exactly
    }

    It 'also restarts when zpack.json is unchanged' {
        $dir = New-TestPack
        Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir) | Out-Null
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-Restart', '-PackDir', $dir)
        $r.Stdout | Should -Match 'unchanged'
        Should -Invoke Restart-AxiZebar -ModuleName AxiBar -Times 1 -Exactly
    }

    It 'never restarts without -Restart' {
        $dir = New-TestPack
        Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir) | Out-Null
        Should -Invoke Restart-AxiZebar -ModuleName AxiBar -Times 0 -Exactly
    }

    It 'does not restart when the sync failed' {
        $dir = New-TestPack -NoBase
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir, '-Restart')
        $r.ExitCode | Should -Be 1
        Should -Invoke Restart-AxiZebar -ModuleName AxiBar -Times 0 -Exactly
    }
}

Describe 'Stop-AxiProcessTree' {
    It 'kills the process and its children (a stream child must not outlive Zebar)' {
        $marker = "axi-tree-test-$([guid]::NewGuid().ToString('N'))"
        $inner = "Start-Sleep 60 # $marker"
        $outer = "Start-Process powershell -WindowStyle Hidden -ArgumentList '-NoProfile','-Command','$inner'; Start-Sleep 60"
        $parent = Start-Process powershell -WindowStyle Hidden -PassThru -ArgumentList '-NoProfile', '-Command', $outer
        try {
            $child = $null
            for ($i = 0; $i -lt 50 -and -not $child; $i++) {
                Start-Sleep -Milliseconds 200
                $child = Get-CimInstance Win32_Process -Filter "ParentProcessId=$($parent.Id)" |
                    Where-Object { $_.CommandLine -like "*$marker*" }
            }
            $child | Should -Not -BeNullOrEmpty
            Stop-AxiProcessTree -ProcessId $parent.Id
            Start-Sleep -Milliseconds 500
            Get-Process -Id $parent.Id -ErrorAction SilentlyContinue | Should -BeNullOrEmpty
            Get-Process -Id $child.ProcessId -ErrorAction SilentlyContinue | Should -BeNullOrEmpty
        }
        finally {
            Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like "*$marker*" } |
                ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
            Stop-Process -Id $parent.Id -Force -ErrorAction SilentlyContinue
        }
    }
}

Describe 'Restart-AxiZebar' {
    It 'kills each running Zebar as a tree, then starts it again' {
        Mock Test-Path { $true } -ModuleName AxiBar
        Mock Get-Process { [pscustomobject]@{ Id = 4242 } } -ModuleName AxiBar -ParameterFilter { $Name -eq 'zebar' }
        Mock Wait-Process {} -ModuleName AxiBar
        Mock Stop-AxiProcessTree {} -ModuleName AxiBar
        Mock Stop-Process {} -ModuleName AxiBar
        Mock Start-Process {} -ModuleName AxiBar
        Restart-AxiZebar
        Should -Invoke Stop-AxiProcessTree -ModuleName AxiBar -Times 1 -Exactly -ParameterFilter { $ProcessId -eq 4242 }
        Should -Invoke Stop-Process -ModuleName AxiBar -Times 0 -Exactly
        Should -Invoke Start-Process -ModuleName AxiBar -Times 1 -Exactly
    }
}

Describe 'axi.ps1 sync with the AppBar helper' {
    BeforeAll {
        function script:Add-HelperSource {
            param([string]$PackDir, [string]$Code)
            $bin = Join-Path $PackDir 'bin'
            New-Item -ItemType Directory -Force -Path $bin | Out-Null
            $src = Join-Path $bin 'AxiAppBar.cs'
            if ($Code) { [IO.File]::WriteAllText($src, $Code, $script:Utf8) }
            else { Copy-Item -LiteralPath (Join-Path (Join-Path $script:RepoRoot 'bin') 'AxiAppBar.cs') -Destination $src }
            $src
        }
    }

    It 'compiles bin\axi-appbar.exe and allows only the sidebar to run it with the reserve command' {
        $dir = New-TestPack
        Add-HelperSource -PackDir $dir | Out-Null
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 0
        $r.Stderr | Should -BeNullOrEmpty
        $exe = Join-Path (Join-Path $dir 'bin') 'axi-appbar.exe'
        Test-Path -LiteralPath $exe -PathType Leaf | Should -BeTrue
        $pack = Read-Pack $dir
        $rule = "$exe|^reserve [A-Za-z0-9._-]{1,64}`$"
        (Get-WidgetRule $pack 'sidebar') | Should -Contain $rule
        foreach ($name in 'bar', 'panel', 'settings', 'toggle') {
            (Get-WidgetRule $pack $name) | Should -Not -Contain $rule
        }
        $err = Join-Path $TestDrive 'appbar-err.txt'
        $p = Start-Process -FilePath $exe -ArgumentList 'reserve', 'axi-bar-pester-none' -Wait -PassThru -NoNewWindow -RedirectStandardError $err
        $p.ExitCode | Should -Be 3
        [IO.File]::ReadAllText($err).Trim() | Should -Be 'window not found'
        $p = Start-Process -FilePath $exe -ArgumentList 'release', 'axi-bar' -Wait -PassThru -NoNewWindow -RedirectStandardError $err
        $p.ExitCode | Should -Be 2
    }

    It 'does not recompile an exe that is newer than its source' {
        $dir = New-TestPack
        Add-HelperSource -PackDir $dir | Out-Null
        (Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)).ExitCode | Should -Be 0
        $exe = Join-Path (Join-Path $dir 'bin') 'axi-appbar.exe'
        $stamp = [datetime]::UtcNow.AddMinutes(5)
        (Get-Item -LiteralPath $exe).LastWriteTimeUtc = $stamp
        Install-AxiAppBarHelper -PackDir $dir | Should -Be $exe
        (Get-Item -LiteralPath $exe).LastWriteTimeUtc | Should -Be $stamp
    }

    It 'without a source, adds no helper rule and builds nothing' {
        $dir = New-TestPack
        (Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)).ExitCode | Should -Be 0
        (Get-WidgetRule (Read-Pack $dir) 'sidebar') | Where-Object { $_ -like '*axi-appbar.exe*' } | Should -BeNullOrEmpty
        Install-AxiAppBarHelper -PackDir $dir | Should -BeNullOrEmpty
    }

    It 'a source that does not compile only warns: zpack.json is still written, without the rule' {
        $dir = New-TestPack
        Add-HelperSource -PackDir $dir -Code 'public static class Broken { this is not C# }' | Out-Null
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 0
        $r.Stderr | Should -Match 'could not build axi-appbar\.exe, the sidebar uses PowerShell instead'
        Test-Path -LiteralPath (Join-Path $dir 'zpack.json') | Should -BeTrue
        (Get-WidgetRule (Read-Pack $dir) 'sidebar') | Where-Object { $_ -like '*axi-appbar.exe*' } | Should -BeNullOrEmpty
        @(Get-ChildItem -LiteralPath (Join-Path $dir 'bin') -Filter '*.tmp.exe') | Should -HaveCount 0
    }
}

Describe 'axi.ps1 sync with the audio helper' {
    BeforeAll {
        function script:Add-AudioSource {
            param([string]$PackDir, [string]$Code)
            $bin = Join-Path $PackDir 'bin'
            New-Item -ItemType Directory -Force -Path $bin | Out-Null
            $src = Join-Path $bin 'AxiAudio.cs'
            if ($Code) { [IO.File]::WriteAllText($src, $Code, $script:Utf8) }
            else { Copy-Item -LiteralPath (Join-Path (Join-Path $script:RepoRoot 'bin') 'AxiAudio.cs') -Destination $src }
            $src
        }
    }

    It 'compiles bin\axi-audio.exe and allows the module widgets to run exactly "capture 60 watch"' {
        $dir = New-TestPack
        Add-AudioSource -PackDir $dir | Out-Null
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 0
        $r.Stderr | Should -BeNullOrEmpty
        $exe = Join-Path (Join-Path $dir 'bin') 'axi-audio.exe'
        Test-Path -LiteralPath $exe -PathType Leaf | Should -BeTrue
        $pack = Read-Pack $dir
        $rule = "$exe|^capture 60 watch`$"
        foreach ($name in 'bar', 'panel', 'sidebar') { (Get-WidgetRule $pack $name) | Should -Contain $rule }
        foreach ($name in 'settings', 'toggle') { (Get-WidgetRule $pack $name) | Should -Not -Contain $rule }
        $err = Join-Path $TestDrive 'audio-err.txt'
        $p = Start-Process -FilePath $exe -ArgumentList 'record' -Wait -PassThru -NoNewWindow -RedirectStandardError $err
        $p.ExitCode | Should -Be 2
        $p = Start-Process -FilePath $exe -ArgumentList 'capture', '500' -Wait -PassThru -NoNewWindow -RedirectStandardError $err
        $p.ExitCode | Should -Be 2
    }

    It 'in watch mode, exits on its own when stdin stays quiet' {
        $dir = New-TestPack
        Add-AudioSource -PackDir $dir | Out-Null
        $exe = Install-AxiAudioHelper -PackDir $dir
        $in = Join-Path $TestDrive 'audio-in.txt'
        $out = Join-Path $TestDrive 'audio-out.txt'
        [IO.File]::WriteAllText($in, '')
        $p = Start-Process -FilePath $exe -ArgumentList 'capture', '20', 'watch' -PassThru -NoNewWindow -RedirectStandardInput $in -RedirectStandardOutput $out
        $null = $p.Handle  # without a cached handle ExitCode stays $null after WaitForExit
        $p.WaitForExit(15000) | Should -BeTrue
        $p.ExitCode | Should -Be 0
        $first = @(Get-Content -LiteralPath $out)[0] | ConvertFrom-Json
        @($first.b) | Should -HaveCount 48
    }

    It 'a source that does not compile only warns: zpack.json is still written, without the rule' {
        $dir = New-TestPack
        Add-AudioSource -PackDir $dir -Code 'public static class Broken { this is not C# }' | Out-Null
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 0
        $r.Stderr | Should -Match 'could not build axi-audio\.exe, the spectrum provider is unavailable'
        (Get-WidgetRule (Read-Pack $dir) 'bar') | Where-Object { $_ -like '*axi-audio.exe*' } | Should -BeNullOrEmpty
    }
}

Describe 'axi.ps1 sync keeps a helper it cannot rebuild' {
    It 'keeps the previous axi-audio.exe and its rule when the new source does not build' {
        $dir = New-TestPack
        $bin = Join-Path $dir 'bin'
        New-Item -ItemType Directory -Force -Path $bin | Out-Null
        Copy-Item -LiteralPath (Join-Path (Join-Path $script:RepoRoot 'bin') 'AxiAudio.cs') -Destination (Join-Path $bin 'AxiAudio.cs')
        (Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)).ExitCode | Should -Be 0
        $exe = Join-Path $bin 'axi-audio.exe'
        (Get-Item -LiteralPath $exe).LastWriteTimeUtc = [datetime]::UtcNow.AddMinutes(-5)
        [IO.File]::WriteAllText((Join-Path $bin 'AxiAudio.cs'), 'public static class Broken { this is not C# }', $script:Utf8)
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 0
        $r.Stderr | Should -Match 'could not rebuild axi-audio\.exe, keeping the previous build'
        (Get-WidgetRule (Read-Pack $dir) 'bar') | Should -Contain "$exe|^capture 60 watch`$"
    }
}
