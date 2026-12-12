#Requires -Version 5.1
# Secrets in Windows Credential Manager through advapi32 (CredWriteW/CredReadW/CredDeleteW), promoted from spike S11.
# No extra modules. CRED_TYPE_GENERIC, target "axi-bar:<name>", persistence LOCAL_MACHINE.
#
# The P/Invoke type is compiled inline on every process start (Add-Type -TypeDefinition, ~0.3 s). There is deliberately
# no on-disk compiled cache: a writable cache DLL that this script loads would be a code-injection point.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$script:TargetPrefix = 'axi-bar:'
# \z (not $): in .NET '$' also matches before a trailing newline.
$script:NamePattern = '^[a-z0-9][a-z0-9._-]{0,63}\z'

$script:CredSource = @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

namespace AxiBar
{
    public static class CredNative
    {
        private const uint CRED_TYPE_GENERIC = 1;
        private const uint CRED_PERSIST_LOCAL_MACHINE = 2;
        private const int ERROR_NOT_FOUND = 1168;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct CREDENTIAL
        {
            public uint Flags;
            public uint Type;
            public string TargetName;
            public string Comment;
            public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
            public uint CredentialBlobSize;
            public IntPtr CredentialBlob;
            public uint Persist;
            public uint AttributeCount;
            public IntPtr Attributes;
            public string TargetAlias;
            public string UserName;
        }

        [DllImport("advapi32.dll", EntryPoint = "CredWriteW", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool CredWrite(ref CREDENTIAL credential, uint flags);

        [DllImport("advapi32.dll", EntryPoint = "CredReadW", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool CredRead(string target, uint type, uint flags, out IntPtr credential);

        [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool CredDelete(string target, uint type, uint flags);

        [DllImport("advapi32.dll", SetLastError = false)]
        private static extern void CredFree(IntPtr buffer);

        public static void Write(string target, string userName, string secret)
        {
            byte[] bytes = System.Text.Encoding.Unicode.GetBytes(secret);
            IntPtr blob = Marshal.AllocCoTaskMem(bytes.Length);
            try
            {
                Marshal.Copy(bytes, 0, blob, bytes.Length);
                CREDENTIAL c = new CREDENTIAL();
                c.Type = CRED_TYPE_GENERIC;
                c.TargetName = target;
                c.UserName = userName;
                c.CredentialBlobSize = (uint)bytes.Length;
                c.CredentialBlob = blob;
                c.Persist = CRED_PERSIST_LOCAL_MACHINE;
                if (!CredWrite(ref c, 0)) throw new Win32Exception(Marshal.GetLastWin32Error());
            }
            finally
            {
                Array.Clear(bytes, 0, bytes.Length);
                Marshal.Copy(new byte[bytes.Length], 0, blob, bytes.Length);
                Marshal.FreeCoTaskMem(blob);
            }
        }

        // Returns null when the credential does not exist.
        public static string Read(string target)
        {
            IntPtr p;
            if (!CredRead(target, CRED_TYPE_GENERIC, 0, out p))
            {
                int err = Marshal.GetLastWin32Error();
                if (err == ERROR_NOT_FOUND) return null;
                throw new Win32Exception(err);
            }
            try
            {
                CREDENTIAL c = (CREDENTIAL)Marshal.PtrToStructure(p, typeof(CREDENTIAL));
                if (c.CredentialBlob == IntPtr.Zero || c.CredentialBlobSize == 0) return string.Empty;
                int size = (int)c.CredentialBlobSize;
                try { return Marshal.PtrToStringUni(c.CredentialBlob, size / 2); }
                finally { Marshal.Copy(new byte[size], 0, c.CredentialBlob, size); }
            }
            finally { CredFree(p); }
        }

        // Returns false when the credential does not exist.
        public static bool Delete(string target)
        {
            if (CredDelete(target, CRED_TYPE_GENERIC, 0)) return true;
            int err = Marshal.GetLastWin32Error();
            if (err == ERROR_NOT_FOUND) return false;
            throw new Win32Exception(err);
        }
    }
}
'@

function Test-AxiSecretName {
    <#
    .SYNOPSIS
    True when the logical secret name matches ^[a-z0-9][a-z0-9._-]{0,63}$ (case-sensitive).
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param([AllowNull()][AllowEmptyString()][string]$Name)

    ($null -ne $Name) -and ($Name -cmatch $script:NamePattern)
}

function Get-AxiSecretTarget {
    <#
    .SYNOPSIS
    Builds the Credential Manager target name ("axi-bar:<name>") and validates the logical name.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)][AllowEmptyString()][string]$Name
    )

    if (-not (Test-AxiSecretName -Name $Name)) {
        throw "Invalid secret name '$Name': use 1-64 chars of [a-z0-9._-], starting with a letter or digit."
    }
    return ($script:TargetPrefix + $Name)
}

function Initialize-AxiCredType {
    <#
    .SYNOPSIS
    Makes [AxiBar.CredNative] available (inline compile, skipped when already loaded). Returns 'loaded' or 'inline'.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param()

    if ('AxiBar.CredNative' -as [type]) { return 'loaded' }
    Add-Type -TypeDefinition $script:CredSource -Language CSharp
    return 'inline'
}

function ConvertTo-AxiPlainText {
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory)][securestring]$Secure)

    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Secure)
    try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
}

function Set-AxiSecretPlain {
    # TEST HELPER ONLY (not exported): stores a literal value. Production code must use Set-AxiSecret.
    [CmdletBinding(SupportsShouldProcess)]
    [OutputType([void])]
    param(
        [Parameter(Mandatory)][string]$Name,
        [Parameter(Mandatory)][AllowEmptyString()][string]$Text
    )

    $target = Get-AxiSecretTarget -Name $Name
    if (-not $PSCmdlet.ShouldProcess($target, 'CredWrite')) { return }
    Initialize-AxiCredType | Out-Null
    [AxiBar.CredNative]::Write($target, $env:USERNAME, $Text)
}

function Test-AxiInteractiveConsole {
    [CmdletBinding()]
    [OutputType([bool])]
    param()

    [Environment]::UserInteractive -and -not [Console]::IsInputRedirected
}

function Set-AxiSecret {
    <#
    .SYNOPSIS
    Stores a secret. The value is read with Read-Host -AsSecureString; it is never accepted as an argument.
    #>
    [CmdletBinding(SupportsShouldProcess)]
    [OutputType([void])]
    param(
        [Parameter(Mandatory)][string]$Name
    )

    $target = Get-AxiSecretTarget -Name $Name
    if (-not (Test-AxiInteractiveConsole)) {
        throw 'Set-AxiSecret needs an interactive console: it prompts for the value and refuses redirected stdin.'
    }
    $secure = Read-Host -Prompt "Value for $target (input hidden)" -AsSecureString
    try {
        $plain = ConvertTo-AxiPlainText -Secure $secure
        if ([string]::IsNullOrEmpty($plain)) { throw 'Empty value: nothing stored.' }
        if (-not $PSCmdlet.ShouldProcess($target, 'CredWrite')) { return }
        Initialize-AxiCredType | Out-Null
        [AxiBar.CredNative]::Write($target, $env:USERNAME, $plain)
    }
    finally { $secure.Dispose() }
}

function Get-AxiSecret {
    <#
    .SYNOPSIS
    Returns the secret value, or $null when it does not exist.
    #>
    [CmdletBinding()]
    [OutputType([string])]
    param(
        [Parameter(Mandatory)][string]$Name
    )

    $target = Get-AxiSecretTarget -Name $Name
    Initialize-AxiCredType | Out-Null
    $value = [AxiBar.CredNative]::Read($target)
    return $value
}

function Test-AxiSecret {
    <#
    .SYNOPSIS
    True when the secret exists (does not print it).
    #>
    [CmdletBinding()]
    [OutputType([bool])]
    param(
        [Parameter(Mandatory)][string]$Name
    )

    $target = Get-AxiSecretTarget -Name $Name
    Initialize-AxiCredType | Out-Null
    return ($null -ne [AxiBar.CredNative]::Read($target))
}

function Remove-AxiSecret {
    <#
    .SYNOPSIS
    Deletes the secret. Returns $true if something was deleted.
    #>
    [CmdletBinding(SupportsShouldProcess)]
    [OutputType([bool])]
    param(
        [Parameter(Mandatory)][string]$Name
    )

    $target = Get-AxiSecretTarget -Name $Name
    if (-not $PSCmdlet.ShouldProcess($target, 'CredDelete')) { return $false }
    Initialize-AxiCredType | Out-Null
    return [AxiBar.CredNative]::Delete($target)
}

function Invoke-AxiSecretCommand {
    <#
    .SYNOPSIS
    `secret <set|get|status|delete> <name>`. Returns ExitCode, Stdout, Stderr, NoNewline (never writes to the console).
    Exit codes: 0 ok, 1 runtime failure, 2 usage/invalid name, 3 `get` of an absent secret.
    #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param([AllowNull()][string[]]$Arguments)

    $res = { param($code, $out, $err, $raw) [pscustomobject]@{ ExitCode = $code; Stdout = $out; Stderr = $err; NoNewline = [bool]$raw } }
    $list = @($Arguments | Where-Object { $null -ne $_ })
    if ($list.Count -ne 2 -or @('set', 'get', 'status', 'delete') -cnotcontains $list[0]) {
        return & $res 2 '' 'Usage: axi.ps1 secret <set|get|status|delete> <name>' $false
    }
    $sub = $list[0]
    $name = $list[1]
    if (-not (Test-AxiSecretName -Name $name)) {
        return & $res 2 '' 'axi secret: invalid name (use [a-z0-9][a-z0-9._-]{0,63}).' $false
    }
    try {
        switch -CaseSensitive ($sub) {
            'set' { Set-AxiSecret -Name $name; return & $res 0 'stored' '' $false }
            'get' {
                $value = Get-AxiSecret -Name $name
                if ($null -eq $value) { return & $res 3 '' "axi secret: '$name' not found." $false }
                return & $res 0 $value '' $true
            }
            'status' { return & $res 0 $(if (Test-AxiSecret -Name $name) { 'present' } else { 'absent' }) '' $false }
            default { return & $res 0 $(if (Remove-AxiSecret -Name $name) { 'deleted' } else { 'absent' }) '' $false }
        }
    }
    catch {
        return & $res 1 '' "axi secret ${sub}: $($_.Exception.Message)" $false
    }
}

Export-ModuleMember -Function Test-AxiSecretName, Get-AxiSecretTarget, Initialize-AxiCredType, Set-AxiSecret, Get-AxiSecret, Test-AxiSecret, Remove-AxiSecret, Invoke-AxiSecretCommand
