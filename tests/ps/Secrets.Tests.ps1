#Requires -Version 5.1

BeforeDiscovery {
    $script:IsWindowsHost = ($PSVersionTable.PSVersion.Major -lt 6) -or $IsWindows
}

BeforeAll {
    $script:RepoRoot = Convert-Path (Join-Path (Join-Path $PSScriptRoot '..') '..')
    # AxiBar.psm1 imports AxiSecrets too; Pester's Mock needs a single loaded copy.
    Remove-Module AxiBar, AxiSecrets, AxiToast -Force -ErrorAction SilentlyContinue
    Import-Module (Join-Path (Join-Path $script:RepoRoot 'bin') 'AxiSecrets.psm1') -Force
    $script:IsWindowsHost = ($PSVersionTable.PSVersion.Major -lt 6) -or $IsWindows
    $script:Dummy = 'axi-test-dummy-' + [guid]::NewGuid().ToString('N').Substring(0, 12)
}

AfterAll {
    if ($script:IsWindowsHost) { Remove-AxiSecret -Name $script:Dummy | Out-Null }
}

Describe 'Test-AxiSecretName' {
    It 'accepts <Name>' -ForEach @(
        @{ Name = 'a' }, @{ Name = '0' }, @{ Name = 'cpa-management-key' }, @{ Name = 'a.b_c-d' },
        @{ Name = ('a' * 64) }
    ) {
        Test-AxiSecretName -Name $Name | Should -BeTrue
    }

    It 'rejects <Label>' -ForEach @(
        @{ Label = 'empty'; Name = '' }, @{ Label = 'null'; Name = $null },
        @{ Label = 'uppercase'; Name = 'Abc' }, @{ Label = 'leading dash'; Name = '-a' },
        @{ Label = 'leading dot'; Name = '.a' }, @{ Label = 'colon'; Name = 'a:b' },
        @{ Label = 'slash'; Name = 'a/b' }, @{ Label = 'space'; Name = 'a b' },
        @{ Label = 'too long'; Name = ('a' * 65) }, @{ Label = 'trailing newline'; Name = "abc`n" }
    ) {
        Test-AxiSecretName -Name $Name | Should -BeFalse
    }

    It 'builds the axi-bar target and throws on a bad name' {
        Get-AxiSecretTarget -Name 'k1' | Should -BeExactly 'axi-bar:k1'
        { Get-AxiSecretTarget -Name 'Bad' } | Should -Throw
    }
}

Describe 'Invoke-AxiSecretCommand' {
    It 'rejects bad usage with exit 2' {
        foreach ($case in @(@(), @('get'), @('get', 'a', 'b'), @('SET', 'a'), @('list', 'a'), @('get', 'A'))) {
            $r = Invoke-AxiSecretCommand -Arguments $case
            $r.ExitCode | Should -Be 2
            $r.Stdout | Should -BeNullOrEmpty
            $r.Stderr | Should -Not -BeNullOrEmpty
        }
    }

    It 'set refuses a non-interactive console without prompting' {
        Mock -ModuleName AxiSecrets Test-AxiInteractiveConsole { $false }
        Mock -ModuleName AxiSecrets Read-Host { throw 'must not prompt' }
        $r = Invoke-AxiSecretCommand -Arguments @('set', 'any-name')
        $r.ExitCode | Should -Be 1
        $r.Stderr | Should -Match 'interactive'
        Should -Invoke -ModuleName AxiSecrets Read-Host -Times 0
    }

    Context 'Credential Manager round trip with a dummy name' -Skip:(-not $script:IsWindowsHost) {
        It 'get/status/delete behave on an absent name' {
            (Invoke-AxiSecretCommand -Arguments @('status', $script:Dummy)).Stdout | Should -Be 'absent'
            $r = Invoke-AxiSecretCommand -Arguments @('get', $script:Dummy)
            $r.ExitCode | Should -Be 3
            $r.Stdout | Should -BeNullOrEmpty
            $d = Invoke-AxiSecretCommand -Arguments @('delete', $script:Dummy)
            $d.ExitCode | Should -Be 0
            $d.Stdout | Should -Be 'absent'
        }

        It 'stores through the internal writer, reads it back verbatim (UTF-8 text intact) and deletes idempotently' {
            $value = 'dummy-value-ñ-ΛXI'
            InModuleScope AxiSecrets -Parameters @{ N = $script:Dummy; V = $value } { param($N, $V) Set-AxiSecretPlain -Name $N -Text $V }
            $status = Invoke-AxiSecretCommand -Arguments @('status', $script:Dummy)
            $status.Stdout | Should -Be 'present'
            $status.Stdout | Should -Not -Match 'dummy-value'
            $get = Invoke-AxiSecretCommand -Arguments @('get', $script:Dummy)
            $get.ExitCode | Should -Be 0
            $get.Stdout | Should -BeExactly $value
            $get.NoNewline | Should -BeTrue
            (Invoke-AxiSecretCommand -Arguments @('delete', $script:Dummy)).Stdout | Should -Be 'deleted'
            (Invoke-AxiSecretCommand -Arguments @('delete', $script:Dummy)).Stdout | Should -Be 'absent'
            (Invoke-AxiSecretCommand -Arguments @('status', $script:Dummy)).Stdout | Should -Be 'absent'
        }
    }
}
