// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { POWERSHELL_UTF8_PREFIX } from '../../core/runtime/shell';

describe('PowerShell UTF-8 prefix', () => {
  it('is hardcoded identically in bin/AxiBar.psm1 so sync and shell.ts cannot drift', () => {
    const text = readFileSync(new URL('../../bin/AxiBar.psm1', import.meta.url), 'utf8');
    expect(text).toContain(`$script:PowerShellUtf8Prefix = '${POWERSHELL_UTF8_PREFIX}'`);
  });
});
