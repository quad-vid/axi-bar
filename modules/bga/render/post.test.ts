import { describe, expect, it } from 'vitest';
import { Painter } from './gl';
import { composeSource, PostChain, type PostEffect, type PostFrame } from './post';
import { PALETTE } from '../content/theme';
import { LOOKS } from '../content/scenes';
import { TargetPool } from './targets';
import { fakeWebGl } from '../__tests__/harness';

const fx = (id: string, patch: Partial<PostEffect> = {}): PostEffect => ({
  id,
  hooks: {},
  params: [],
  resolution: 'full',
  enabled: true,
  ...patch,
});

const frame = (patch: Partial<PostFrame> = {}): PostFrame => ({
  time: 0,
  flash: 0,
  kick: 0,
  bass: 0,
  level: 0,
  width: 640,
  height: 360,
  look: LOOKS.mech,
  palette: PALETTE,
  extras: {},
  ...patch,
});

function rig() {
  const gl = fakeWebGl();
  const calls = (gl as unknown as { calls: string[] }).calls;
  const painter = new Painter(gl);
  painter.width = 640;
  painter.height = 360;
  const pool = new TargetPool(gl, false);
  const chain = new PostChain(gl);
  chain.setBase(320, 180);
  const image = pool.acquire(320, 180);
  const draws = (): number => calls.filter((c) => c === 'drawArrays').length;
  return { gl, calls, painter, pool, chain, image, draws };
}

/** A pass effect that draws once and records that it ran. */
const passFx = (id: string, ran: string[], patch: Partial<PostEffect> = {}): PostEffect =>
  fx(id, {
    resolution: 'quarter',
    pass: (ctx) => {
      ran.push(id);
      const out = ctx.pool.acquire(...ctx.size(ctx.resolution));
      ctx.painter.draw();
      return { [`u${id}`]: out };
    },
    ...patch,
  });

describe('composeSource', () => {
  it('places hooks in chain order', () => {
    const a = fx('a', { hooks: { sample: '/*A*/' } });
    const b = fx('b', { hooks: { sample: '/*B*/' } });
    const ab = composeSource([a, b]);
    const ba = composeSource([b, a]);
    expect(ab.indexOf('/*A*/')).toBeGreaterThan(-1);
    expect(ab.indexOf('/*A*/')).toBeLessThan(ab.indexOf('/*B*/'));
    expect(ba.indexOf('/*B*/')).toBeLessThan(ba.indexOf('/*A*/'));
  });

  it('keeps the hook points in pipeline order and leaves out absent effects', () => {
    const src = composeSource([
      fx('x', { hooks: { post: '/*POST*/', pixel: '/*PIXEL*/', grade: '/*GRADE*/' } }),
    ]);
    expect(src.indexOf('/*PIXEL*/')).toBeLessThan(src.indexOf('/*GRADE*/'));
    expect(src.indexOf('/*GRADE*/')).toBeLessThan(src.indexOf('/*POST*/'));
    expect(composeSource([])).not.toContain('/*');
  });
});

describe('PostChain', () => {
  it('draws only the composite when every effect is disabled', () => {
    const { chain, painter, pool, image, draws } = rig();
    const ran: string[] = [];
    chain.add(passFx('a', ran, { enabled: false }));
    chain.add(passFx('b', ran, { enabled: false }));
    chain.render(painter, pool, image, frame());
    expect(ran).toEqual([]);
    expect(draws()).toBe(1);
  });

  it('runs the enabled passes in chain order, then the composite', () => {
    const { chain, painter, pool, image, draws } = rig();
    const ran: string[] = [];
    chain.add(passFx('b', ran));
    chain.add(passFx('c', ran));
    chain.add(passFx('a', ran), 0);
    chain.render(painter, pool, image, frame());
    expect(ran).toEqual(['a', 'b', 'c']);
    expect(draws()).toBe(4);
  });

  it('skips an effect whose active() says no for this frame', () => {
    const { chain, painter, pool, image, draws } = rig();
    const ran: string[] = [];
    chain.add(passFx('crt', ran, { active: (f) => f.look.crt }));
    chain.render(painter, pool, image, frame({ look: LOOKS.mech }));
    expect(ran).toEqual([]);
    expect(draws()).toBe(1);
    chain.render(painter, pool, image, frame({ look: LOOKS.crt }));
    expect(ran).toEqual(['crt']);
    expect(draws()).toBe(3);
  });

  it('does not compile the code of a disabled effect', () => {
    const { gl, chain, painter, pool, image } = rig();
    const sources: string[] = [];
    (gl as unknown as Record<string, unknown>).shaderSource = (_s: unknown, src: string) =>
      sources.push(src);
    chain.add(fx('x', { hooks: { post: '/*X*/' }, enabled: false }));
    chain.render(painter, pool, image, frame());
    expect(sources.join('\n')).not.toContain('/*X*/');
    chain.setEnabled('x', true);
    chain.render(painter, pool, image, frame());
    expect(sources.join('\n')).toContain('/*X*/');
  });

  it('returns the targets of a pass that throws halfway', () => {
    const { chain, painter, pool, image } = rig();
    chain.add(
      fx('boom', {
        pass: (ctx) => {
          ctx.pool.acquire(8, 8);
          throw new Error('boom');
        },
      }),
    );
    expect(() => {
      chain.render(painter, pool, image, frame());
    }).toThrow('boom');
    expect(pool.inUse).toBe(1);
  });

  it('returns the pass targets to the pool after each frame', () => {
    const { calls, chain, painter, pool, image } = rig();
    chain.add(passFx('a', []));
    chain.render(painter, pool, image, frame());
    const made = calls.filter((c) => c === 'createTexture').length;
    chain.render(painter, pool, image, frame());
    expect(calls.filter((c) => c === 'createTexture')).toHaveLength(made);
  });

  it('rejects a duplicate id, an unknown effect and an invalid param', () => {
    const { chain } = rig();
    chain.add(fx('a'));
    expect(() => chain.add(fx('a'))).toThrow(/duplicate/);
    expect(() => {
      chain.setEnabled('nope', true);
    }).toThrow(/nope/);
    const bad = { type: 'float', min: 0, max: 1, default: 2, step: 0.1, label: 'gain' } as const;
    expect(() => chain.add(fx('b', { params: [bad] }))).toThrow(/default 2 outside 0\.\.1/);
  });
});
