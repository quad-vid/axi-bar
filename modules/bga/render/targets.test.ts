import { describe, expect, it } from 'vitest';
import { TargetPool } from './targets';
import { fakeWebGl } from '../__tests__/harness';

const calls = (gl: WebGL2RenderingContext): string[] =>
  (gl as unknown as { calls: string[] }).calls;

describe('TargetPool', () => {
  it('reuses a released target of the same size', () => {
    const pool = new TargetPool(fakeWebGl(), false);
    const a = pool.acquire(64, 32);
    pool.release(a);
    expect(pool.acquire(64, 32)).toBe(a);
  });

  it('hands out distinct targets while both are in use', () => {
    const gl = fakeWebGl();
    const pool = new TargetPool(gl, false);
    const a = pool.acquire(64, 32);
    const b = pool.acquire(64, 32);
    expect(b).not.toBe(a);
    expect(calls(gl).filter((c) => c === 'createTexture')).toHaveLength(2);
  });

  it('does not share targets of different sizes', () => {
    const pool = new TargetPool(fakeWebGl(), false);
    const a = pool.acquire(64, 32);
    pool.release(a);
    const b = pool.acquire(32, 32);
    expect(b).not.toBe(a);
    expect([b.width, b.height]).toEqual([32, 32]);
  });

  it('rejects releasing a target that is not in use', () => {
    const pool = new TargetPool(fakeWebGl(), false);
    const a = pool.acquire(8, 8);
    pool.release(a);
    expect(() => {
      pool.release(a);
    }).toThrow(/not in use/);
  });

  it('counts the targets in use', () => {
    const pool = new TargetPool(fakeWebGl(), false);
    const a = pool.acquire(8, 8);
    pool.acquire(8, 8);
    expect(pool.inUse).toBe(2);
    pool.release(a);
    expect(pool.inUse).toBe(1);
  });

  it('releases what a scope acquired and kept, even when it throws', () => {
    const pool = new TargetPool(fakeWebGl(), false);
    const kept = pool.acquire(8, 8);
    expect(() => {
      pool.scope(() => {
        pool.acquire(8, 8);
        const b = pool.acquire(4, 4);
        pool.release(b);
        throw new Error('compile failed');
      });
    }).toThrow('compile failed');
    expect(pool.inUse).toBe(1);
    expect(pool.scope(() => pool.acquire(16, 16).width)).toBe(16);
    expect(pool.inUse).toBe(1);
    pool.release(kept);
  });

  it('deletes every target on dispose, in use or not, and stays usable', () => {
    const gl = fakeWebGl();
    const pool = new TargetPool(gl, false);
    const a = pool.acquire(8, 8);
    pool.acquire(8, 8);
    pool.acquire(16, 16);
    pool.release(a);
    pool.dispose();
    expect(calls(gl).filter((c) => c === 'deleteTexture')).toHaveLength(3);
    expect(calls(gl).filter((c) => c === 'deleteFramebuffer')).toHaveLength(3);
    expect(pool.acquire(8, 8)).not.toBe(a);
  });
});
