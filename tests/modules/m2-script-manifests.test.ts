// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { validateManifest } from '../../core/sdk/validate';
import { parseOutput } from '../../core/slots/output';

function loadScriptCommand(id: string, program: string) {
  const file = new URL(`../../modules/${id}/manifest.json`, import.meta.url);
  const raw: unknown = JSON.parse(readFileSync(file, 'utf8'));
  const result = validateManifest(raw);
  if (!result.ok) throw new Error(`${id}: ${result.errors.join('; ')}`);

  const { manifest } = result;
  expect(manifest).toMatchObject({ id, kind: 'script', apiVersion: 1 });
  expect(manifest.entry).toBeUndefined();
  expect(manifest.permissions).toEqual({ shell: [program] });
  const { command } = manifest;
  if (!command) throw new Error(`${id}: missing script command`);
  expect(command).toMatchObject({ program, output: 'text' });
  expect(command.map).toBeDefined();
  return command;
}

describe('M2 script manifests', () => {
  it('polls the fixed NVIDIA temperature query and maps its plain-text output', () => {
    const command = loadScriptCommand('gpu-temp', 'nvidia-smi');
    expect(command).toMatchObject({
      args: ['--query-gpu=temperature.gpu', '--format=csv,noheader'],
      interval: 10000,
    });
    expect(parseOutput('57\r\n', command)).toMatchObject({
      ok: true,
      view: { text: '57°', tooltip: 'GPU 57 °C', icon: 'thermometer', state: 'normal' },
    });
    expect(parseOutput('42\r\n', command)).toMatchObject({
      ok: true,
      view: { text: '42°', tooltip: 'GPU 42 °C' },
    });
  });

  it('maps a fixed cmd greeting without JSON quoting or a wrapper executable', () => {
    const command = loadScriptCommand('hello', 'cmd');
    expect(command.args).toEqual(['/d', '/c', 'echo', 'Hello']);
    expect(command.map).toMatchObject({ text: '{data.text}' });
    expect(parseOutput('Hello\r\n', command)).toMatchObject({
      ok: true,
      view: { text: 'Hello', state: 'normal' },
    });
  });
});
