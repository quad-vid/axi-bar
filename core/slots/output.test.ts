import { describe, expect, it, vi } from 'vitest';
import { gpuTemp } from '../sdk/manifest.fixtures';
import {
  MAX_TEXT_LENGTH,
  applyMap,
  initialView,
  mutedView,
  parseOutput,
  type ItemView,
} from './output';

const log = () => ({ warn: vi.fn<(message: string) => void>() });

function view(stdout: string, command: Parameters<typeof parseOutput>[1] = {}): ItemView {
  const result = parseOutput(stdout, command);
  if (!result.ok) throw new Error(`expected ok, got: ${result.error}`);
  return result.view;
}

function failure(stdout: string, command: Parameters<typeof parseOutput>[1] = {}): string {
  const result = parseOutput(stdout, command);
  if (result.ok) throw new Error('expected an error');
  return result.error;
}

describe('parseOutput · json contract (§6.1)', () => {
  it('accepts the full example and fills defaults', () => {
    const v = view(
      JSON.stringify({
        text: '3',
        icon: 'check-square',
        tooltip: '3 pending',
        state: 'warning',
        badge: 1,
        hidden: false,
        progress: 0.4,
        level: 0.6,
        charging: true,
        data: { a: 1 },
      }),
    );
    expect(v).toEqual({
      text: '3',
      icon: 'check-square',
      tooltip: '3 pending',
      state: 'warning',
      badge: 1,
      hidden: false,
      progress: 0.4,
      level: 0.6,
      charging: true,
      data: { a: 1 },
    });
  });

  it('defaults: normal state, no badge, visible, empty data', () => {
    expect(view('{"text":"x"}')).toEqual({
      text: 'x',
      state: 'normal',
      badge: 0,
      hidden: false,
      charging: false,
      data: {},
    });
  });

  it('accepts icon without text and tolerates BOM, whitespace and unknown keys', () => {
    expect(view('\uFEFF  {"icon":"bolt","extra":1}\r\n').icon).toBe('bolt');
    expect(view('{"icon":"bolt"}').text).toBe('');
  });

  it.each([
    ['{}', 'text or icon'],
    ['{"tooltip":"only"}', 'text or icon'],
    ['{"text":5}', 'text: must be a string'],
    ['{"icon":5}', 'icon: must be a string'],
    ['{"text":"x","tooltip":5}', 'tooltip: must be a string'],
    ['{"text":"x","state":"bogus"}', 'state: must be one of'],
    ['{"text":"x","badge":1.5}', 'badge: must be an integer >= 0'],
    ['{"text":"x","badge":-1}', 'badge: must be an integer >= 0'],
    ['{"text":"x","badge":"2"}', 'badge: must be an integer >= 0'],
    ['{"text":"x","hidden":"no"}', 'hidden: must be a boolean'],
    ['{"text":"x","charging":1}', 'charging: must be a boolean'],
    ['{"text":"x","progress":1.01}', 'progress: must be a number between 0 and 1'],
    ['{"text":"x","progress":-0.01}', 'progress: must be a number between 0 and 1'],
    ['{"text":"x","progress":"0.5"}', 'progress: must be a number between 0 and 1'],
    ['{"text":"x","level":2}', 'level: must be a number between 0 and 1'],
    ['{"text":"x","data":[1]}', 'data: must be an object'],
    ['{"text":"x","data":null}', 'data: must be an object'],
  ])('rejects %s', (stdout, message) => {
    expect(failure(stdout)).toContain(message);
  });

  it.each(['normal', 'active', 'warning', 'critical', 'muted'])('accepts state %s', (state) => {
    expect(view(JSON.stringify({ text: 'x', state })).state).toBe(state);
  });

  it.each([0, 1, 0.5])('accepts progress and level %s (bounds are inclusive)', (n) => {
    const v = view(JSON.stringify({ text: 'x', progress: n, level: n }));
    expect([v.progress, v.level]).toEqual([n, n]);
  });

  it('rejects instead of clamping out-of-range numbers', () => {
    expect(failure('{"text":"x","level":1.0001}')).toContain('level');
  });

  it('badge 0 is valid (hides the pill)', () => {
    expect(view('{"text":"x","badge":0}').badge).toBe(0);
  });

  it('truncates text over 40 characters with an ellipsis', () => {
    expect(view(JSON.stringify({ text: 'a'.repeat(MAX_TEXT_LENGTH) })).text).toBe('a'.repeat(40));
    const long = view(JSON.stringify({ text: 'a'.repeat(41) })).text;
    expect(long).toBe(`${'a'.repeat(39)}…`);
    expect([...long]).toHaveLength(40);
  });

  it('counts code points, not UTF-16 units', () => {
    const text = '😀'.repeat(41);
    expect([...view(JSON.stringify({ text })).text]).toHaveLength(40);
  });

  it.each([
    ['', 'empty output'],
    ['   \n', 'empty output'],
    ['{nope', 'invalid JSON'],
    ['hello', 'invalid JSON'],
    ['[1,2]', 'JSON object'],
    ['null', 'JSON object'],
    ['"str"', 'JSON object'],
    ['42', 'JSON object'],
  ])('rejects unusable output %j', (stdout, message) => {
    expect(failure(stdout)).toContain(message);
  });
});

describe('parseOutput · output: text (§6.1.1)', () => {
  it('without map the trimmed stdout becomes the text', () => {
    expect(view('  hola mundo \r\n', { output: 'text' }).text).toBe('hola mundo');
  });

  it('empty text output is an error', () => {
    expect(failure('\n', { output: 'text' })).toContain('empty output');
  });

  it('gpu-temp example: "52" → text "52°"', () => {
    const v = view('52\r\n', gpuTemp.command ?? {});
    expect(v.text).toBe('52°');
    expect(v.icon).toBe('thermometer');
    expect(v.tooltip).toBe('GPU 52 °C');
  });

  it('json output + map reads the parsed object as data', () => {
    const v = view(
      JSON.stringify({ load: 0.4, items: ['a', 'b'], nested: { x: 'y' }, n: 7, s: 'critical' }),
      {
        output: 'json',
        map: {
          text: '{data.items.1}-{data.nested.x}',
          progress: '{data.load}',
          badge: '{data.n}',
          state: '{data.s}',
        },
      },
    );
    expect(v).toMatchObject({ text: 'b-y', progress: 0.4, badge: 7, state: 'critical' });
  });

  it('json output + map rejects invalid JSON and non-objects', () => {
    expect(failure('x', { map: { text: '{data.a}' } })).toContain('invalid JSON');
    expect(failure('[1]', { map: { text: '{data.0}' } })).toContain('JSON object');
  });

  it('a mapped result is validated like §6.1', () => {
    expect(failure('x', { output: 'text', map: { text: '{data.text}', state: 'wat' } })).toContain(
      'state',
    );
  });

  it('a missing field does not break the item: empty string and one warning', () => {
    const l = log();
    const result = parseOutput('52', { output: 'text', map: { text: '{data.nope}°' } }, l);
    expect(result).toMatchObject({ ok: true, view: { text: '°' } });
    expect(l.warn).toHaveBeenCalledTimes(1);
    expect(l.warn.mock.calls[0]?.[0]).toContain('data.nope');
  });
});

describe('applyMap', () => {
  const data = {
    text: '52',
    list: ['zero', 'one'],
    obj: { deep: { v: 'ok' } },
    n: 3,
    t: true,
    f: false,
    nil: null,
  };

  it('substitutes dotted paths and list indexes', () => {
    const result = applyMap(
      { text: '{data.obj.deep.v}/{data.list.0}/{data.list.1}', tooltip: 'n={data.n}' },
      data,
      log(),
    );
    expect(result).toEqual({ ok: true, output: { text: 'ok/zero/one', tooltip: 'n=3' } });
  });

  it('null becomes an empty string without a warning', () => {
    const l = log();
    expect(applyMap({ text: '[{data.nil}]' }, data, l)).toEqual({
      ok: true,
      output: { text: '[]' },
    });
    expect(l.warn).not.toHaveBeenCalled();
  });

  it('warns once per distinct missing path', () => {
    const l = log();
    const result = applyMap(
      { text: '{data.a}{data.a}', tooltip: '{data.a}{data.b}', icon: '{data.list.9}' },
      data,
      l,
    );
    expect(result).toEqual({ ok: true, output: { text: '', tooltip: '', icon: '' } });
    expect(l.warn).toHaveBeenCalledTimes(3);
  });

  it('never evaluates: prototype access, expressions and calls stay inert', () => {
    const l = log();
    const result = applyMap(
      {
        text: '{data.constructor}|{data.__proto__}|{data.list.length}|{data.obj.toString}',
        tooltip: '{1+1}|{alert(1)}|{data.list.0.toUpperCase()}|{}',
        icon: '{data}|{data.obj}',
      },
      data,
      l,
    );
    expect(result).toEqual({
      ok: true,
      output: {
        text: '|||',
        tooltip: '{1+1}|{alert(1)}||{}',
        icon: '|',
      },
    });
    expect(l.warn).toHaveBeenCalled();
  });

  it('leaves text without placeholders and unbalanced braces untouched', () => {
    expect(applyMap({ text: 'a { b } c {data.text' }, data, log())).toEqual({
      ok: true,
      output: { text: 'a { b } c {data.text' },
    });
  });

  it.each([
    ['progress', '{data.n}', 3],
    ['level', '{data.text}', 52],
    ['badge', '{data.n}', 3],
  ] as const)('numeric field %s needs a single placeholder with a finite number', (f, t, n) => {
    expect(applyMap({ [f]: t }, data, log())).toEqual({ ok: true, output: { [f]: n } });
  });

  it.each([
    ['literal number', '0.5'],
    ['placeholder with extra text', '{data.n}%'],
    ['two placeholders', '{data.n}{data.n}'],
    ['non-numeric value', '{data.list.0}'],
    ['boolean value', '{data.t}'],
    ['null value', '{data.nil}'],
    ['object value', '{data.obj}'],
    ['empty string value', '{data.missing}'],
    ['expression', '{data.n + 1}'],
  ])('numeric field rejects %s', (_label, template) => {
    const result = applyMap({ progress: template }, data, log());
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('progress');
  });

  it('a blank numeric string is not a number', () => {
    expect(applyMap({ badge: '{data.blank}' }, { blank: '  ' }, log()).ok).toBe(false);
  });

  it('boolean fields accept only true or false', () => {
    expect(applyMap({ hidden: '{data.t}', charging: '{data.f}' }, data, log())).toEqual({
      ok: true,
      output: { hidden: true, charging: false },
    });
    const bad = applyMap({ hidden: '{data.n}' }, data, log());
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error).toContain('hidden');
  });

  it('numeric template with a missing field warns and fails', () => {
    const l = log();
    expect(applyMap({ level: '{data.gone}' }, data, l).ok).toBe(false);
    expect(l.warn).toHaveBeenCalledTimes(1);
  });
});

describe('view helpers', () => {
  it('initialView is muted, shows the manifest icon or a dash', () => {
    expect(initialView('bolt')).toMatchObject({ text: '', icon: 'bolt', state: 'muted' });
    expect(initialView()).toMatchObject({ text: '—', state: 'muted' });
    expect(initialView().icon).toBeUndefined();
  });

  it('mutedView keeps the last state but flips to muted', () => {
    const last = view('{"text":"52°","state":"critical","badge":2}');
    expect(mutedView(last)).toEqual({ ...last, state: 'muted' });
  });
});
