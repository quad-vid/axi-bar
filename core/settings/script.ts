// The PowerShell one-liner that writes a file into the pack's `user/` folder, plus the matching `argsRegex`.
// Pure module (no zebar import) so Node tooling can import it and derive the regex from the same template.

export interface WriteParts {
  /** Absolute Windows path of `<pack>\user`. */
  dir: string;
  /** File name inside `dir`. */
  file: string;
  /** `W` = (re)create the temp file, `A` = append a chunk. */
  mode: 'W' | 'A';
  /** True = finish: optional `.bak` copy, then `Move-Item -Force` tmp -> target. */
  last: boolean;
  backup: boolean;
  base64: string;
}

/** Base64 characters per command (a multiple of 4: each chunk decodes on its own). */
export const CHUNK = 8000;

/** Placeholder tokens: `@DIR@`, `@FILE@`, `@MODE@`, `@LAST@`, `@BACKUP@`, `@B64@`. */
export const TEMPLATE =
  "$d='@DIR@';$f='@FILE@';$m='@MODE@';$e=@LAST@;$k=@BACKUP@;$b='@B64@';" +
  '$null=New-Item -ItemType Directory -Force -Path $d;' +
  "$t=Join-Path $d ($f+'.tmp');" +
  '$x=[Convert]::FromBase64String($b);' +
  "if($m -eq 'W'){[IO.File]::WriteAllBytes($t,$x)}" +
  "else{$s=[IO.File]::Open($t,'Append');$s.Write($x,0,$x.Length);$s.Close()};" +
  'if($e -eq 1){$p=Join-Path $d $f;' +
  "if($k -eq 1 -and (Test-Path $p)){Copy-Item -Force $p ($p+'.bak')};" +
  'Move-Item -Force $t $p}';

export const ARGS_PREFIX = ['-NoProfile', '-NonInteractive', '-Command'];

/** Slot patterns used to build the regex (Rust `regex` syntax). Dir: drive path, no quotes, no `;`. */
const SLOT_REGEX: Record<string, string> = {
  DIR: '[A-Za-z]:\\\\[^\';"]{1,200}',
  FILE: '[A-Za-z0-9._-]{1,40}',
  MODE: '[WA]',
  LAST: '[01]',
  BACKUP: '[01]',
  B64: '[A-Za-z0-9+/=]{1,8000}',
};

export function buildScript(p: WriteParts): string {
  // Function replacers: `$` in a replacement string would be interpreted as a pattern.
  return TEMPLATE.replace('@DIR@', () => p.dir)
    .replace('@FILE@', () => p.file)
    .replace('@MODE@', () => p.mode)
    .replace('@LAST@', () => (p.last ? '1' : '0'))
    .replace('@BACKUP@', () => (p.backup ? '1' : '0'))
    .replace('@B64@', () => p.base64);
}

/** Escapes text for a literal match in a Rust `regex`. */
export function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** `argsRegex` for the joined args `-NoProfile -NonInteractive -Command <script>`. */
export function buildArgsRegex(): string {
  const parts = TEMPLATE.split(/(@[A-Z0-9]+@)/);
  const body = parts
    .map((part) => {
      const m = /^@([A-Z0-9]+)@$/.exec(part);
      if (m?.[1]) {
        const slot = SLOT_REGEX[m[1]];
        if (!slot) throw new Error(`unknown slot ${m[1]}`);
        return slot;
      }
      return escapeRegex(part);
    })
    .join('');
  return `^${escapeRegex(ARGS_PREFIX.join(' '))} ${body}$`;
}
