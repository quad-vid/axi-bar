#!/usr/bin/env node
// Runs scripts/check-ps.ps1 (PSScriptAnalyzer + Pester 5) with the right PowerShell:
//  - native Windows / Linux / macOS: `pwsh` if available, else `powershell.exe`;
//  - WSL: host Windows PowerShell, with the script path converted by `wslpath -w`
//    (UNC \\wsl.localhost\<distro>\...), with ExecutionPolicy Bypass.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const script = resolve(root, 'scripts', 'check-ps.ps1');

function isWsl() {
  if (process.platform !== 'linux') return false;
  try {
    return /microsoft/i.test(readFileSync('/proc/version', 'utf8'));
  } catch {
    return false;
  }
}

function exists(cmd) {
  const probe = process.platform === 'win32' ? 'where' : 'which';
  return spawnSync(probe, [cmd], { stdio: 'ignore' }).status === 0;
}

function wslpath(p) {
  const r = spawnSync('wslpath', ['-w', p], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`wslpath failed: ${r.stderr}`);
  return r.stdout.trim();
}

const wsl = isWsl();
// Under WSL prefer the host Windows PowerShell 5.1 (the target runtime of Zebar's shellExec).
let exe;
if (wsl && exists('powershell.exe')) exe = 'powershell.exe';
else if (exists('pwsh')) exe = 'pwsh';
else if (exists('powershell.exe')) exe = 'powershell.exe';
else if (exists('powershell')) exe = 'powershell';
else {
  console.error('check:ps: neither pwsh nor powershell.exe was found');
  process.exit(1);
}

const file = wsl ? wslpath(script) : script;
const repo = wsl ? wslpath(root) : root;
const args = [
  '-NoProfile',
  '-NonInteractive',
  '-ExecutionPolicy',
  'Bypass',
  '-File',
  file,
  '-RepoRoot',
  repo,
];
console.log(`check:ps → ${exe} ${file}`);
const r = spawnSync(exe, args, { stdio: 'inherit', cwd: wsl ? '/mnt/c' : root });
if (r.error) {
  console.error(r.error.message);
  process.exit(1);
}
process.exit(r.status ?? 1);
