#Requires -Version 5.1

BeforeAll {
    $script:RepoRoot = Convert-Path (Join-Path (Join-Path $PSScriptRoot '..') '..')
    Import-Module (Join-Path (Join-Path $script:RepoRoot 'bin') 'AxiBar.psm1') -Force
    $script:Utf8 = New-Object Text.UTF8Encoding $false
    $script:BaseText = [IO.File]::ReadAllText((Join-Path $script:RepoRoot 'zpack.base.json'), $script:Utf8)
    $script:Counter = 0

    function script:New-Pack {
        param([string[]]$ManifestJson = @())
        $script:Counter++
        $dir = Join-Path $TestDrive "core$($script:Counter)"
        New-Item -ItemType Directory -Force -Path (Join-Path $dir 'modules') | Out-Null
        [IO.File]::WriteAllText((Join-Path $dir 'zpack.base.json'), $script:BaseText, $script:Utf8)
        $i = 0
        foreach ($json in $ManifestJson) {
            $i++
            $d = Join-Path (Join-Path $dir 'modules') "m$i"
            New-Item -ItemType Directory -Force -Path $d | Out-Null
            [IO.File]::WriteAllText((Join-Path $d 'manifest.json'), $json, $script:Utf8)
        }
        $dir
    }

    function script:New-Manifest {
        param([string]$Id, [string]$Permissions)
        '{ "id": "' + $Id + '", "name": "T", "version": "0.1.0", "apiVersion": 1, "kind": "script", "slot": "right", "permissions": ' + $Permissions + ' }'
    }

    function script:Get-WidgetRegex {
        param($Pack, [string]$Widget)
        $w = @($Pack.widgets) | Where-Object { $_.name -eq $Widget }
        , @(@($w.privileges.shellCommands) | ForEach-Object { $_.argsRegex })
    }

    # Rust's `regex` (what Zebar uses) anchors `$` at the very end of the text; .NET `$` also matches before a
    # final "\n". Evaluate with \z so tests see what Zebar sees.
    function script:Test-RustMatch {
        param([string]$Text, [string]$Regex)
        $net = if ($Regex.EndsWith('$')) { $Regex.Substring(0, $Regex.Length - 1) + '\z' } else { $Regex }
        [regex]::IsMatch($Text, $net)
    }

    function script:Get-ExpectedHead {
        param([string]$Dir)
        $path = [IO.Path]::GetFullPath((Join-Path (Join-Path $Dir 'bin') 'axi.ps1'))
        '^-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ' + (ConvertTo-AxiRegexEscape $path) + ' '
    }
}

Describe 'axi.ps1 sync core rules' {
    BeforeAll {
        $script:Slot = '[A-Za-z]:\\[^'';"]{1,200}'
        $m1 = New-Manifest -Id 'quota-a' -Permissions '{ "secrets": ["cpa-management-key", "other.key"], "toast": true }'
        $m2 = New-Manifest -Id 'quota-b' -Permissions '{ "secrets": ["cpa-management-key", "Bad Name", "x:y"], "toast": false }'
        $script:Dir = New-Pack -ManifestJson @($m1, $m2)
        $script:Result = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $script:Dir)
        $script:Pack = [IO.File]::ReadAllText((Join-Path $script:Dir 'zpack.json'), $script:Utf8) | ConvertFrom-Json
        $script:Head = Get-ExpectedHead -Dir $script:Dir
        $b64 = '[A-Za-z0-9+/=]{4,8000}'
        $script:Expected = @(
            ($script:Head + 'secret get cpa-management-key$'),
            ($script:Head + 'secret status cpa-management-key$'),
            ($script:Head + 'secret get other\.key$'),
            ($script:Head + 'secret status other\.key$'),
            ($script:Head + 'toast -Title64 ' + $b64 + '(?: -Body64 ' + $b64 + ')?(?: -Tag [A-Za-z0-9][A-Za-z0-9._:-]{0,63})?$')
        )
    }

    It 'succeeds and warns for each invalid secret name' {
        $script:Result.ExitCode | Should -Be 0
        $script:Result.Stderr | Should -Match "skipping secret 'Bad Name' of quota-b"
        $script:Result.Stderr | Should -Match "skipping secret 'x:y' of quota-b"
    }

    It 'adds exactly the expected rules to <Widget>, deduplicated, after the base rules' -ForEach @(
        @{ Widget = 'bar' }, @{ Widget = 'panel' }, @{ Widget = 'sidebar' }, @{ Widget = 'settings' }
    ) {
        $base = [IO.File]::ReadAllText((Join-Path $script:RepoRoot 'zpack.base.json'), $script:Utf8) | ConvertFrom-Json
        $userDir = ConvertTo-AxiRegexEscape (Join-Path $script:Dir 'user')
        $baseRules = @(foreach ($r in @(Get-WidgetRegex $base $Widget)) { if ($r) { $r.Replace($script:Slot, $userDir) } })
        $rules = Get-WidgetRegex $script:Pack $Widget
        $rules | Should -Be (@($baseRules) + @($script:Expected))
    }

    It 'adds no rule to toggle' {
        $base = $script:BaseText | ConvertFrom-Json
        (Get-WidgetRegex $script:Pack 'toggle').Count | Should -Be (Get-WidgetRegex $base 'toggle').Count
    }

    It 'never generates secret set or delete rules' {
        $all = @($script:Pack.widgets | ForEach-Object { $_.privileges.shellCommands } | ForEach-Object { $_.argsRegex })
        @($all | Where-Object { $_ -match 'secret (set|delete)' }).Count | Should -Be 0
        @($all | Where-Object { $_ -match 'secret (get|status)' }).Count | Should -BeGreaterThan 0
    }

    It 'the generated rules match exactly the intended argument vectors' {
        $path = [IO.Path]::GetFullPath((Join-Path (Join-Path $script:Dir 'bin') 'axi.ps1'))
        $prefix = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File $path"
        $rules = Get-WidgetRegex $script:Pack 'settings'
        $hit = { param($line) @($rules | Where-Object { [regex]::IsMatch($line, $_) }).Count }
        (& $hit "$prefix secret get cpa-management-key") | Should -Be 1
        (& $hit "$prefix secret status other.key") | Should -Be 1
        (& $hit "$prefix secret get other-key") | Should -Be 0
        (& $hit "$prefix secret get cpa-management-key extra") | Should -Be 0
        (& $hit "$prefix secret set cpa-management-key") | Should -Be 0
        (& $hit "$prefix secret delete cpa-management-key") | Should -Be 0
        (& $hit "$prefix toast -Title64 QUJD") | Should -Be 1
        (& $hit "$prefix toast -Title64 QUJD -Body64 QUJD -Tag quota:low") | Should -Be 1
        (& $hit "$prefix toast -Title64 QUJD -Tag bad` tag") | Should -Be 0
        (& $hit "$prefix toast -Body64 QUJD") | Should -Be 0
        (& $hit "$prefix toast -Title64 QUJD -Tag -x") | Should -Be 0
        (& $hit "$prefix toast -Title64 QUJD -Tag .x") | Should -Be 0
    }

    It 'rejects other script paths, reordered args, a missing -ExecutionPolicy Bypass and a trailing newline' {
        $path = [IO.Path]::GetFullPath((Join-Path (Join-Path $script:Dir 'bin') 'axi.ps1'))
        $rules = Get-WidgetRegex $script:Pack 'bar'
        $hit = { param($line) @($rules | Where-Object { Test-RustMatch $line $_ }).Count }
        $good = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File $path secret get cpa-management-key"
        (& $hit $good) | Should -Be 1
        (& $hit ($good + "`n")) | Should -Be 0
        (& $hit ($good + "`r`n")) | Should -Be 0
        (& $hit ($good -replace [regex]::Escape($path), ($path -replace 'axi\.ps1', 'evil.ps1'))) | Should -Be 0
        (& $hit ($good -replace [regex]::Escape($path), 'C:\other\bin\axi.ps1')) | Should -Be 0
        (& $hit "-NonInteractive -NoProfile -ExecutionPolicy Bypass -File $path secret get cpa-management-key") | Should -Be 0
        (& $hit "-NoProfile -NonInteractive -File $path secret get cpa-management-key") | Should -Be 0
        (& $hit "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File $path secret get cpa-management-key -Extra") | Should -Be 0
        (& $hit " $good") | Should -Be 0
        (& $hit "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File $path toast -Title64 QUJD`n") | Should -Be 0
    }

    It 'a second run is unchanged' {
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $script:Dir)
        $r.Stdout | Should -Be 'zpack.json unchanged.'
    }
}

Describe 'axi.ps1 sync core rules, edge cases' {
    It 'adds no helper rules when nothing declares secrets or toast' {
        $dir = New-Pack -ManifestJson @((New-Manifest -Id 'plain' -Permissions '{ "shell": [] }'))
        Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir) | Out-Null
        $pack = [IO.File]::ReadAllText((Join-Path $dir 'zpack.json'), $script:Utf8) | ConvertFrom-Json
        $base = $script:BaseText | ConvertFrom-Json
        foreach ($w in 'bar', 'panel', 'sidebar', 'settings') { (Get-WidgetRegex $pack $w).Count | Should -Be (Get-WidgetRegex $base $w).Count }
    }

    It 'emits only the toast rule when only toast is declared' {
        $dir = New-Pack -ManifestJson @((New-Manifest -Id 'notify' -Permissions '{ "toast": true }'))
        Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir) | Out-Null
        $pack = [IO.File]::ReadAllText((Join-Path $dir 'zpack.json'), $script:Utf8) | ConvertFrom-Json
        $all = Get-WidgetRegex $pack 'settings'
        $head = Get-ExpectedHead -Dir $dir
        $mine = @($all | Where-Object { $_.StartsWith($head, [StringComparison]::Ordinal) })
        $mine.Count | Should -Be 1
        $mine[0] | Should -Match 'toast -Title64'
    }

    It 'ignores secrets of a manifest that is invalid overall (bad id) without crashing' {
        $dir = New-Pack -ManifestJson @((New-Manifest -Id 'Bad_Id' -Permissions '{ "secrets": ["ok-name"] }'))
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 0
        $pack = [IO.File]::ReadAllText((Join-Path $dir 'zpack.json'), $script:Utf8) | ConvertFrom-Json
        @(Get-WidgetRegex $pack 'bar' | Where-Object { $_ -match 'secret get ok-name' }).Count | Should -Be 0
    }

    It 'warns when permissions.secrets is not an array of strings' {
        $dir = New-Pack -ManifestJson @((New-Manifest -Id 'odd' -Permissions '{ "secrets": "cpa" }'))
        $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir)
        $r.ExitCode | Should -Be 0
        $r.Stderr | Should -Match 'permissions\.secrets must be an array of strings'
    }
}

Describe 'axi.ps1 sync locks the settings-write rule to <pack>\user' {
    BeforeAll {
        # Real args of core/settings/script.ts (TEMPLATE): dir/file/mode/last/backup/base64 filled in.
        $script:BuildWrite = {
            param([string]$Dir)
            '-NoProfile -NonInteractive -Command ' +
            "`$d='$Dir';`$f='settings.json';`$m='W';`$e=1;`$k=1;`$b='QUJD';" +
            '$null=New-Item -ItemType Directory -Force -Path $d;' +
            "`$t=Join-Path `$d (`$f+'.tmp');" +
            '$x=[Convert]::FromBase64String($b);' +
            "if(`$m -eq 'W'){[IO.File]::WriteAllBytes(`$t,`$x)}" +
            "else{`$s=[IO.File]::Open(`$t,'Append');`$s.Write(`$x,0,`$x.Length);`$s.Close()};" +
            'if($e -eq 1){$p=Join-Path $d $f;' +
            "if(`$k -eq 1 -and (Test-Path `$p)){Copy-Item -Force `$p (`$p+'.bak')};" +
            'Move-Item -Force $t $p}'
        }
        $script:Dir = New-Pack -ManifestJson @()
        Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $script:Dir) | Out-Null
        $script:Pack = [IO.File]::ReadAllText((Join-Path $script:Dir 'zpack.json'), $script:Utf8) | ConvertFrom-Json
        $script:Slot = '[A-Za-z]:\\[^'';"]{1,200}'
    }

    It 'the base still carries the generic DIR slot (dev/e2e) and the generated file has none left' {
        $baseRules = Get-WidgetRegex ($script:BaseText | ConvertFrom-Json) 'bar'
        @($baseRules | Where-Object { $_.Contains($script:Slot) }).Count | Should -Be 1
        $text = [IO.File]::ReadAllText((Join-Path $script:Dir 'zpack.json'), $script:Utf8)
        $text.Contains('{1,200}') | Should -BeFalse
        foreach ($w in 'bar', 'sidebar', 'settings') {
            foreach ($r in (Get-WidgetRegex $script:Pack $w)) { $r.Contains($script:Slot) | Should -BeFalse }
        }
    }

    It 'admits a real write into the pack user folder on <Widget>' -ForEach @(@{ Widget = 'bar' }, @{ Widget = 'sidebar' }, @{ Widget = 'settings' }) {
        $line = & $script:BuildWrite (Join-Path $script:Dir 'user')
        $rules = Get-WidgetRegex $script:Pack $Widget
        $hits = @($rules | Where-Object { Test-RustMatch $line $_ })
        $hits.Count | Should -Be 1
    }

    It 'rejects writes into other directories on <Widget>' -ForEach @(@{ Widget = 'bar' }, @{ Widget = 'sidebar' }, @{ Widget = 'settings' }) {
        $rules = Get-WidgetRegex $script:Pack $Widget
        foreach ($other in @(
                (Join-Path $script:Dir 'bin'),
                (Join-Path $script:Dir 'user\..\bin'),
                (Join-Path $script:Dir 'userx'),
                (Join-Path (Join-Path $script:Dir 'user') 'sub'),
                'C:\Users\x\AppData\Local\axi-bar\cache'
            )) {
            $line = & $script:BuildWrite $other
            @($rules | Where-Object { Test-RustMatch $line $_ }).Count | Should -Be 0
        }
    }

    It 'works with a relative -PackDir (resolved against the session location) and gives the same absolute rules' {
        $abs = New-Pack -ManifestJson @((New-Manifest -Id 'rel' -Permissions '{ "secrets": ["rel-key"] }'))
        Push-Location (Split-Path -Parent $abs)
        try { $r = Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', ('.\' + (Split-Path -Leaf $abs))) }
        finally { Pop-Location }
        $r.ExitCode | Should -Be 0
        $pack = [IO.File]::ReadAllText((Join-Path $abs 'zpack.json'), $script:Utf8) | ConvertFrom-Json
        $rules = Get-WidgetRegex $pack 'settings'
        $head = Get-ExpectedHead -Dir $abs
        @($rules | Where-Object { $_ -ceq ($head + 'secret get rel-key$') }).Count | Should -Be 1
        $line = & $script:BuildWrite (Join-Path $abs 'user')
        @($rules | Where-Object { Test-RustMatch $line $_ }).Count | Should -Be 1
    }

    It 'a trailing backslash on -PackDir changes nothing' {
        $dir = New-Pack -ManifestJson @()
        Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', ($dir + '\')) | Out-Null
        $a = [IO.File]::ReadAllText((Join-Path $dir 'zpack.json'), $script:Utf8)
        Invoke-AxiCommand -Command 'sync' -Arguments @('-PackDir', $dir) | Out-Null
        [IO.File]::ReadAllText((Join-Path $dir 'zpack.json'), $script:Utf8) | Should -BeExactly $a
    }
}
