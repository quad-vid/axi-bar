// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkMarkdownLinks,
  extractLinks,
  findBrokenLinks,
  localPath,
} from '../../scripts/lib/md-links.mjs';

let tmp: string;

function put(path: string, content = ''): void {
  mkdirSync(join(path, '..'), { recursive: true });
  writeFileSync(path, content);
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), 'axi-md-'));
});
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe('localPath', () => {
  it('ignores http(s), mailto, anchors and empty targets', () => {
    for (const t of ['https://a.b/c', 'http://a', 'mailto:a@b.c', '#sec', '', '//cdn/x']) {
      expect(localPath(t)).toBeNull();
    }
  });
  it('strips #fragment and ?query and decodes the URI', () => {
    expect(localPath('docs/a%20b.md#x')).toBe('docs/a b.md');
    expect(localPath('img.png?raw=1')).toBe('img.png');
    expect(localPath('#only')).toBeNull();
    expect(localPath('?q=1')).toBeNull();
  });
});

describe('extractLinks', () => {
  it('finds links, images, <dest> and definitions; ignores code', () => {
    const md = [
      '[a](a.md) ![i](img/x.png "t") [b](<sp ace.md>)',
      '[ref]: ./r.md',
      '`[c](code.md)`',
      '```',
      '[d](fenced.md)',
      '```',
    ].join('\n');
    expect(extractLinks(md).map((l) => l.target)).toEqual([
      'a.md',
      'img/x.png',
      'sp ace.md',
      './r.md',
    ]);
  });
});

describe('findBrokenLinks / checkMarkdownLinks', () => {
  it('detects broken links with line numbers and accepts existing ones', () => {
    put(join(tmp, 'ok.md'));
    const broken = findBrokenLinks(join(tmp, 'README.md'), 'x\n[ok](ok.md#h) [no](nope.md)\n');
    expect(broken).toEqual([{ file: join(tmp, 'README.md'), line: 2, target: 'nope.md' }]);
  });

  it('scans the tree excluding ignored folders', () => {
    put(join(tmp, 'a.md'), '[x](missing.md)');
    put(join(tmp, 'sub', 'b.md'), '[up](../a.md)');
    for (const d of ['node_modules', 'dist', 'coverage', 'design']) {
      put(join(tmp, d, 'z.md'), '[x](missing.md)');
    }
    const broken = checkMarkdownLinks(tmp);
    expect(broken.map((b) => b.file)).toEqual([join(tmp, 'a.md')]);
  });
});
