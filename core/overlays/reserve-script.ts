// How the sidebar re-sends its AppBar reservation (ABM_QUERYPOS + ABM_SETPOS): the native helper
// `bin\axi-appbar.exe` first, the PowerShell one-liner (with its `argsRegex`) as the fallback.
// Pure module (no zebar import), like settings/script.ts.
import { ARGS_PREFIX, escapeRegex } from '../settings/script';

/** Placeholder token: `@PACK@` (the pack id inside the window title `Zebar - <pack> / sidebar`). */
export const RESERVE_TEMPLATE =
  "$w='Zebar - @PACK@ / sidebar';" +
  "Add-Type -Namespace AxiAb -Name N -MemberDefinition '" +
  '[StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Rr, B; } ' +
  '[StructLayout(LayoutKind.Sequential)] public struct A { public int cb; public IntPtr h; public uint msg; public uint edge; public R rc; public IntPtr lp; } ' +
  '[DllImport("user32.dll")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c); ' +
  '[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t); ' +
  '[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r); ' +
  '[DllImport("shell32.dll")] public static extern IntPtr SHAppBarMessage(uint m, ref A d);' +
  "';" +
  '$null=[AxiAb.N]::SetThreadDpiAwarenessContext([IntPtr](-4));' +
  "$h=[AxiAb.N]::FindWindow('Tauri Window',$w);" +
  "if($h -eq [IntPtr]::Zero){[Console]::Error.WriteLine('window not found');exit 3};" +
  '$r=New-Object AxiAb.N+R;' +
  'if(-not [AxiAb.N]::GetWindowRect($h,[ref]$r)){exit 4};' +
  '$a=New-Object AxiAb.N+A;' +
  '$a.cb=[Runtime.InteropServices.Marshal]::SizeOf($a);' +
  '$a.h=$h;$a.edge=2;$a.rc=$r;' +
  '$null=[AxiAb.N]::SHAppBarMessage(2,[ref]$a);' +
  '$a.rc.L=$a.rc.Rr-($r.Rr-$r.L);' +
  'if([AxiAb.N]::SHAppBarMessage(3,[ref]$a) -eq [IntPtr]::Zero){exit 5};' +
  "'{0},{1},{2},{3}' -f $a.rc.L,$a.rc.T,$a.rc.Rr,$a.rc.B";

/** Pack id as it may appear in the window title (also the regex slot, Rust `regex` syntax). */
export const PACK_SLOT_REGEX = '[A-Za-z0-9._-]{1,64}';
const PACK_RE = /^[A-Za-z0-9._-]{1,64}$/;

function checkPackId(packId: string): void {
  if (!PACK_RE.test(packId)) throw new Error(`invalid pack id: ${JSON.stringify(packId)}`);
}

/** Builds the script for `packId`; throws when it is not a plain pack id (no injection). */
export function buildReserveScript(packId: string): string {
  checkPackId(packId);
  return RESERVE_TEMPLATE.replace('@PACK@', () => packId);
}

// Native helper (bin/AxiAppBar.cs, compiled by `axi.ps1 sync`): same QUERYPOS + SETPOS in ~30 ms
// instead of ~0.6 s, plus a check that the work area shrank. Both values must equal
// $script:AppBarHelperExe and $script:AppBarArgsRegex in bin/AxiBar.psm1 (a vitest test pins them).
export const APPBAR_HELPER_EXE = 'axi-appbar.exe';
export const APPBAR_ARGS_REGEX = `^reserve ${PACK_SLOT_REGEX}$`;

/** Absolute path of the helper; the `program` of its zpack rule is this exact string. */
export function appBarHelperPath(packDir: string): string {
  return `${packDir}\\bin\\${APPBAR_HELPER_EXE}`;
}

/** Arguments of `axi-appbar.exe reserve <packId>`; throws on an invalid pack id. */
export function buildAppBarArgs(packId: string): string[] {
  checkPackId(packId);
  return ['reserve', packId];
}

/** `argsRegex` for the joined args `-NoProfile -NonInteractive -Command <script>`. */
export function buildReserveArgsRegex(): string {
  const body = RESERVE_TEMPLATE.split('@PACK@').map(escapeRegex).join(PACK_SLOT_REGEX);
  return `^${escapeRegex(ARGS_PREFIX.join(' '))} ${body}$`;
}
