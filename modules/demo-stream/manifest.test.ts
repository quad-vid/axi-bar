// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { execArgsRegex } from '../../core/runtime/exec-template';
import { POWERSHELL_UTF8_PREFIX, withPowerShellUtf8 } from '../../core/runtime/shell';
import { validateManifest } from '../../core/sdk/validate';

const raw: unknown = JSON.parse(readFileSync(new URL('manifest.json', import.meta.url), 'utf8'));

describe('demo-stream manifest', () => {
  it('is a valid stream module with a powershell command', () => {
    const result = validateManifest(raw);
    if (!result.ok) throw new Error(result.errors.join('; '));
    expect(result.manifest).toMatchObject({
      id: 'demo-stream',
      kind: 'stream',
      slot: 'right',
      permissions: { shell: ['powershell'] },
      command: { program: 'powershell' },
    });
    expect(result.manifest.command?.interval).toBeUndefined();
  });

  it('generates a regex that matches the args Zebar receives (with the UTF-8 prefix)', () => {
    const result = validateManifest(raw);
    if (!result.ok || !result.manifest.command) throw new Error('invalid manifest');
    const { program, args } = result.manifest.command;
    const sent = withPowerShellUtf8(program, args);
    expect(sent[2]).toBe('-Command');
    expect(sent[3]!.startsWith(POWERSHELL_UTF8_PREFIX)).toBe(true);
    expect(new RegExp(execArgsRegex({ program, args })).test(sent.join(' '))).toBe(true);
    expect(new RegExp(execArgsRegex({ program, args })).test(args.join(' '))).toBe(false);
  });
});
