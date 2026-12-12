#Requires -Version 5.1

BeforeAll {
    $script:RepoRoot = Convert-Path (Join-Path (Join-Path $PSScriptRoot '..') '..')
    Import-Module (Join-Path (Join-Path $script:RepoRoot 'bin') 'AxiToast.psm1') -Force
    $script:B64 = { param($t) ConvertTo-AxiBase64 -Text $t }
}

Describe 'ConvertFrom-AxiBase64' {
    It 'round-trips UTF-8 text' {
        ConvertFrom-AxiBase64 -Value (ConvertTo-AxiBase64 -Text 'ñ ΛXI ⚠') | Should -BeExactly 'ñ ΛXI ⚠'
    }

    It 'rejects <Label>' -ForEach @(
        @{ Label = 'a bad alphabet'; Value = 'ab*d' }, @{ Label = 'bad padding'; Value = 'abc' },
        @{ Label = 'trailing newline'; Value = "QUJD`n" }, @{ Label = 'invalid UTF-8'; Value = '/w==' }
    ) {
        { ConvertFrom-AxiBase64 -Value $Value } | Should -Throw
    }
}

Describe 'Test-AxiToastTag' {
    It 'accepts <Tag>' -ForEach @(@{ Tag = 'a' }, @{ Tag = 'quota:cpa.low-1_x' }, @{ Tag = ('a' * 64) }, @{ Tag = '9-x' }) {
        Test-AxiToastTag -Value $Tag | Should -BeTrue
    }
    It 'rejects <Label>' -ForEach @(
        @{ Label = 'empty'; Tag = '' }, @{ Label = 'null'; Tag = $null }, @{ Label = 'too long'; Tag = ('a' * 65) },
        @{ Label = 'space'; Tag = 'a b' }, @{ Label = 'leading dash'; Tag = '-x' }, @{ Label = 'leading dot'; Tag = '.x' }, @{ Label = 'control char'; Tag = "a`tb" }, @{ Label = 'newline'; Tag = "ab`n" }
    ) {
        Test-AxiToastTag -Value $Tag | Should -BeFalse
    }
}

Describe 'ConvertTo-AxiToastXml' {
    It 'escapes markup in title and body' {
        $xml = ConvertTo-AxiToastXml -Title '<b>"A" & ''B''</b>' -Body '<x/> & y'
        $xml | Should -Match '<text>&lt;b&gt;&quot;A&quot; &amp; &apos;B&apos;&lt;/b&gt;</text>'
        $xml | Should -Match '<text>&lt;x/&gt; &amp; y</text>'
        { [xml]$xml } | Should -Not -Throw
    }
    It 'omits the body node when the body is empty' {
        ([regex]::Matches((ConvertTo-AxiToastXml -Title 't'), '<text>')).Count | Should -Be 1
    }
}

Describe 'ConvertFrom-AxiToastArgument' {
    It 'decodes title, body and tag' {
        $p = ConvertFrom-AxiToastArgument -Arguments @('-Title64', (& $script:B64 'Título'), '-Body64', (& $script:B64 'Cuerpo ⚠'), '-Tag', 'q:1')
        $p.Error | Should -BeNullOrEmpty
        $p.Title | Should -BeExactly 'Título'
        $p.Body | Should -BeExactly 'Cuerpo ⚠'
        $p.Tag | Should -BeExactly 'q:1'
    }
    It 'uses the default tag and an empty body' {
        $p = ConvertFrom-AxiToastArgument -Arguments @('-Title64', (& $script:B64 'T'))
        $p.Error | Should -BeNullOrEmpty
        $p.Body | Should -BeExactly ''
        $p.Tag | Should -BeExactly 'axi-default'
    }
    It 'reports an error for <Label>' -ForEach @(
        @{ Label = 'no arguments'; ToastArgs = @() },
        @{ Label = 'missing title'; ToastArgs = @('-Body64', 'QUJD') },
        @{ Label = 'unknown flag'; ToastArgs = @('-Title64', 'QUJD', '-Group', 'x') },
        @{ Label = 'flag without value'; ToastArgs = @('-Title64', 'QUJD', '-Tag') },
        @{ Label = 'repeated flag'; ToastArgs = @('-Title64', 'QUJD', '-Title64', 'QUJD') },
        @{ Label = 'bad base64'; ToastArgs = @('-Title64', 'QU*D') },
        @{ Label = 'bad tag'; ToastArgs = @('-Title64', 'QUJD', '-Tag', 'a b') },
        @{ Label = 'tag that looks like a parameter'; ToastArgs = @('-Title64', 'QUJD', '-Tag', '-x') },
        @{ Label = 'blank title'; ToastArgs = @('-Title64', 'IA==') },
        @{ Label = 'oversized base64'; ToastArgs = @('-Title64', ('QUJD' * 2001)) }
    ) {
        (ConvertFrom-AxiToastArgument -Arguments $ToastArgs).Error | Should -Not -BeNullOrEmpty
    }
}

Describe 'Invoke-AxiToastCommand' {
    It 'registers then shows with decoded values and the default group handled by the caller' {
        $script:shown = $null
        $script:registered = 0
        $r = Invoke-AxiToastCommand -Arguments @('-Title64', (& $script:B64 'Hola'), '-Tag', 't1') `
            -Show { param($Title, $Body, $Tag) $script:shown = @($Title, $Body, $Tag) } `
            -Register { $script:registered++; 'unchanged' }
        $r.ExitCode | Should -Be 0
        $r.Stdout | Should -Be 'shown'
        $script:registered | Should -Be 1
        $script:shown | Should -Be @('Hola', '', 't1')
    }
    It 'returns 2 on bad input and never calls Show or Register' {
        $script:called = $false
        $r = Invoke-AxiToastCommand -Arguments @('-Title64', '***') -Show { $script:called = $true } -Register { $script:called = $true }
        $r.ExitCode | Should -Be 2
        $script:called | Should -BeFalse
    }
    It 'returns 1 when showing fails' {
        $r = Invoke-AxiToastCommand -Arguments @('-Title64', (& $script:B64 'Hola')) -Show { throw 'boom' } -Register { 'unchanged' }
        $r.ExitCode | Should -Be 1
        $r.Stderr | Should -Match 'boom'
    }
}

Describe 'Invoke-AxiInstallCommand' {
    It 'prints the registration state' {
        $r = Invoke-AxiInstallCommand -Arguments @() -Register { 'created' }
        $r.ExitCode | Should -Be 0
        $r.Stdout | Should -Be 'created'
    }
    It 'rejects extra arguments and reports failures' {
        (Invoke-AxiInstallCommand -Arguments @('x') -Register { 'created' }).ExitCode | Should -Be 2
        (Invoke-AxiInstallCommand -Arguments @() -Register { throw 'denied' }).ExitCode | Should -Be 1
    }
}
