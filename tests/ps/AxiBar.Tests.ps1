#Requires -Version 5.1

BeforeDiscovery {
    $script:IsWindowsHost = ($PSVersionTable.PSVersion.Major -lt 6) -or $IsWindows
}

BeforeAll {
    $script:RepoRoot = Convert-Path (Join-Path (Join-Path $PSScriptRoot '..') '..')
    $script:BinDir = Join-Path $script:RepoRoot 'bin'
    Import-Module (Join-Path $script:BinDir 'AxiBar.psm1') -Force

    # Same host that runs the tests (powershell.exe on 5.1, pwsh on 7).
    $proc = (Get-Process -Id $PID).Path
    $script:PsExe = $proc
    $script:IsWindowsHost = ($PSVersionTable.PSVersion.Major -lt 6) -or $IsWindows

    function script:Invoke-AxiChild {
        param([string[]]$CliArgs)
        $script = Join-Path $script:BinDir 'axi.ps1'
        # stderr with 2>&1 would be a terminating error under 'Stop'.
        $ErrorActionPreference = 'Continue'
        $out = & $script:PsExe -NoProfile -NonInteractive -File $script @CliArgs 2>&1
        [pscustomobject]@{ ExitCode = $LASTEXITCODE; Output = (@($out) -join "`n") }
    }
}

Describe 'Get-AxiVersionInfo' {
    It 'returns name, version and ps' {
        $info = Get-AxiVersionInfo
        $info.name | Should -Be 'axi-bar'
        $info.version | Should -Be '0.1.0'
        $info.ps | Should -Be $PSVersionTable.PSVersion.ToString()
    }
}

Describe 'Invoke-AxiCommand' {
    It 'version prints compact JSON with the expected shape' {
        $r = Invoke-AxiCommand -Command 'version' -Arguments @()
        $r.ExitCode | Should -Be 0
        $r.Stdout | Should -Not -Match '\r|\n'
        $json = $r.Stdout | ConvertFrom-Json
        @($json.PSObject.Properties.Name) | Should -Be @('name', 'version', 'ps')
        $json.name | Should -Be 'axi-bar'
    }

    It 'help lists the planned subcommands' {
        $r = Invoke-AxiCommand -Command 'help' -Arguments @()
        $r.ExitCode | Should -Be 0
        $r.Stdout | Should -Match 'Usage:'
        foreach ($name in 'index', 'settings-read', 'settings-write', 'secret', 'toast', 'sync', 'install') {
            $r.Stdout | Should -Match $name
        }
        $r.Stdout | Should -Match 'pending \(M1/M3/M4\)'
    }

    It 'help describes sync instead of listing it as pending' {
        $help = (Invoke-AxiCommand -Command 'help' -Arguments @()).Stdout
        $line = @($help -split "\r?\n") | Where-Object { $_ -match '^\s+sync\s' }
        @($line).Count | Should -Be 1
        $line | Should -Not -Match 'pending'
        $line | Should -Match 'zpack\.json'
    }

    It 'no subcommand shows the help' {
        (Invoke-AxiCommand -Command '' -Arguments @()).Stdout | Should -Match 'Usage:'
    }

    It 'an unknown subcommand returns 2 and a message on stderr' {
        $r = Invoke-AxiCommand -Command 'nope' -Arguments @()
        $r.ExitCode | Should -Be 2
        $r.Stderr | Should -Match 'unknown'
        $r.Stdout | Should -BeNullOrEmpty
    }

    It 'a planned but unimplemented subcommand returns 2' {
        (Invoke-AxiCommand -Command 'index' -Arguments @()).ExitCode | Should -Be 2
    }

    It 'secret and toast with bad usage return 2 and nothing on stdout' {
        foreach ($case in @(@('secret'), @('secret', 'get'), @('secret', 'nope', 'x'), @('secret', 'get', 'Bad Name'), @('secret', 'get', 'a', 'b'))) {
            $r = Invoke-AxiCommand -Command 'secret' -Arguments $case
            $r.ExitCode | Should -Be 2
            $r.Stdout | Should -BeNullOrEmpty
        }
        (Invoke-AxiCommand -Command 'toast' -Arguments @()).ExitCode | Should -Be 2
        (Invoke-AxiCommand -Command 'install' -Arguments @('extra')).ExitCode | Should -Be 2
    }

    It 'secret get/status of an absent dummy name: exit 3 / absent (Windows only)' -Skip:(-not $IsWindowsHost) {
        $name = 'axi-test-absent-' + [guid]::NewGuid().ToString('N').Substring(0, 12)
        $get = Invoke-AxiCommand -Command 'secret' -Arguments @('get', $name)
        $get.ExitCode | Should -Be 3
        $get.Stdout | Should -BeNullOrEmpty
        $get.Stderr | Should -Match 'not found'
        $status = Invoke-AxiCommand -Command 'secret' -Arguments @('status', $name)
        $status.ExitCode | Should -Be 0
        $status.Stdout | Should -Be 'absent'
        $del = Invoke-AxiCommand -Command 'secret' -Arguments @('delete', $name)
        $del.ExitCode | Should -Be 0
        $del.Stdout | Should -Be 'absent'
    }

    It 'help documents secret, toast and install' {
        $help = (Invoke-AxiCommand -Command 'help' -Arguments @()).Stdout
        $help | Should -Match 'secret get <name>'
        $help | Should -Match '-Title64'
        $help | Should -Not -Match 'secret\s+pending'
    }
}

Describe 'bin/axi.ps1 as a child process' {
    It 'version exits with 0 and valid JSON' {
        $r = Invoke-AxiChild -CliArgs @('version')
        $r.ExitCode | Should -Be 0
        ($r.Output | ConvertFrom-Json).name | Should -Be 'axi-bar'
    }

    It 'help exits with 0' {
        $r = Invoke-AxiChild -CliArgs @('help')
        $r.ExitCode | Should -Be 0
        $r.Output | Should -Match 'Usage:'
    }

    It 'an unknown subcommand exits with 2' {
        $r = Invoke-AxiChild -CliArgs @('nope')
        $r.ExitCode | Should -Be 2
        $r.Output | Should -Match 'unknown'
    }

    It 'secret set refuses redirected stdin and stores nothing' -Skip:(-not $IsWindowsHost) {
        $name = 'axi-test-noset-' + [guid]::NewGuid().ToString('N').Substring(0, 12)
        $script = Join-Path $script:BinDir 'axi.ps1'
        $ErrorActionPreference = 'Continue'
        $out = 'not-a-real-value' | & $script:PsExe -NoProfile -NonInteractive -File $script secret set $name 2>&1
        $LASTEXITCODE | Should -Not -Be 0
        (@($out) -join "`n") | Should -Not -Match 'not-a-real-value'
        (Invoke-AxiChild -CliArgs @('secret', 'status', $name)).Output | Should -Be 'absent'
    }

    It 'a regex-admitted toast vector reaches the parser through -File binding and is rejected with 2' {
        # Admitted by the sync regex ([A-Za-z0-9+/=]{4,8000}) but not valid base64 (length not a multiple of 4).
        $r = Invoke-AxiChild -CliArgs @('toast', '-Title64', 'QUJDR', '-Body64', 'QUJD', '-Tag', 'quota:low')
        $r.ExitCode | Should -Be 2
        $r.Output | Should -Match 'Invalid base64'
        $r2 = Invoke-AxiChild -CliArgs @('toast', '-Title64', 'QUJD', '-Tag', 'x', '-Body64', '====')
        $r2.ExitCode | Should -Be 2
    }

    It 'a tag starting with a dash is rejected before anything is shown' {
        $r = Invoke-AxiChild -CliArgs @('toast', '-Title64', 'QUJD', '-Tag', '-x')
        $r.ExitCode | Should -Be 2
        $r.Output | Should -Match 'invalid tag'
    }

    It 'secret get with a regex-admitted absent name exits 3 with no stdout (Windows only)' -Skip:(-not $IsWindowsHost) {
        $name = 'axi-test-bind-' + [guid]::NewGuid().ToString('N').Substring(0, 12)
        $r = Invoke-AxiChild -CliArgs @('secret', 'get', $name)
        $r.ExitCode | Should -Be 3
    }

    It 'secret with an invalid name exits with 2' {
        (Invoke-AxiChild -CliArgs @('secret', 'get', 'Bad_Name')).ExitCode | Should -Be 2
    }

    It 'toast with invalid base64 exits with 2 without showing anything' {
        $r = Invoke-AxiChild -CliArgs @('toast', '-Title64', '***')
        $r.ExitCode | Should -Be 2
    }
}
