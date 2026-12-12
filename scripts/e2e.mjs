#!/usr/bin/env node
// Runs the Playwright e2e suite. Uses the local Chromium when it can launch
// (CI, a full Linux desktop); otherwise falls back to the official Playwright
// Docker image (WSL without the system libraries Chromium needs).
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);

async function canLaunchLocally() {
  try {
    const browser = await chromium.launch();
    await browser.close();
    return true;
  } catch {
    return false;
  }
}

function run(cmd, cmdArgs) {
  const r = spawnSync(cmd, cmdArgs, { stdio: 'inherit' });
  if (r.error) {
    console.error(r.error.message);
    return 1;
  }
  return r.status ?? 1;
}

if (process.env.CI || (await canLaunchLocally())) {
  process.exit(run('npx', ['--no-install', 'playwright', 'test', ...args]));
}

const { version } = JSON.parse(
  readFileSync(new URL('../node_modules/@playwright/test/package.json', import.meta.url), 'utf8'),
);
const image = `mcr.microsoft.com/playwright:v${version}-noble`;
console.log(`Local Chromium cannot start; using Docker (${image}).`);
const uid = process.getuid?.() ?? 1000;
const gid = process.getgid?.() ?? 1000;
process.exit(
  run('docker', [
    'run',
    '--rm',
    '--ipc=host',
    '--user',
    `${uid}:${gid}`,
    '-e',
    'HOME=/tmp',
    '-e',
    'CI=1',
    '-v',
    `${process.cwd()}:/work`,
    '-w',
    '/work',
    image,
    'npx',
    '--no-install',
    'playwright',
    'test',
    ...args,
  ]),
);
