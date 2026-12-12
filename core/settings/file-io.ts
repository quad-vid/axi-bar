// Real file I/O behind the settings service: read via fetch, write via PowerShell (see script.ts).
import type { SettingsDocument } from './document';
import type { SettingsServiceLog } from './service';
import { ARGS_PREFIX, buildScript, CHUNK } from './script';

export interface SettingsFileIODeps {
  exec: (program: string, args: string[]) => Promise<{ code: number; stderr: string }>;
  /** Absolute Windows pack directory (the folder that holds `dist/` and `user/`). */
  packDir: string;
  fetchText: (url: string) => Promise<{ status: number; text: string }>;
  log: Pick<SettingsServiceLog, 'warn'>;
}

export interface SettingsFileIO {
  readFile: () => Promise<unknown>;
  writeFile: (doc: SettingsDocument) => Promise<void>;
}

const SETTINGS_FILE = 'settings.json';
const STDERR_MAX = 200;

/** `C:\...\axi-bar\dist\bar.html` -> `C:\...\axi-bar` (either separator). */
export function packDirFromHtmlPath(htmlPath: string): string {
  return htmlPath.replace(/[\\/][^\\/]+[\\/][^\\/]+$/, '');
}

function toBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function createSettingsFileIO(deps: SettingsFileIODeps): SettingsFileIO {
  return {
    async readFile(): Promise<unknown> {
      const res = await deps.fetchText(`../user/${SETTINGS_FILE}?t=${Date.now()}`);
      if (res.status === 404) return null;
      if (res.status !== 200) throw new Error(`settings read failed: HTTP ${res.status}`);
      try {
        return JSON.parse(res.text) as unknown;
      } catch (error) {
        deps.log.warn(
          `settings.json is not valid JSON, treating as empty: ${error instanceof Error ? error.message : String(error)}`,
        );
        return {};
      }
    },

    async writeFile(doc: SettingsDocument): Promise<void> {
      const base64 = toBase64Utf8(`${JSON.stringify(doc, null, 2)}\n`);
      const count = Math.max(1, Math.ceil(base64.length / CHUNK));
      const dir = `${deps.packDir}\\user`;
      for (let i = 0; i < count; i++) {
        const out = await deps.exec('powershell', [
          ...ARGS_PREFIX,
          buildScript({
            dir,
            file: SETTINGS_FILE,
            mode: i === 0 ? 'W' : 'A',
            last: i === count - 1,
            backup: true,
            base64: base64.slice(i * CHUNK, (i + 1) * CHUNK),
          }),
        ]);
        if (out.code !== 0) {
          throw new Error(
            `settings write failed (chunk ${i + 1}/${count}, code ${out.code}): ${out.stderr.slice(0, STDERR_MAX)}`,
          );
        }
      }
    },
  };
}
