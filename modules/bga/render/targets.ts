// A pool of render targets: a pass acquires one of the size it needs and releases it when the next pass has
// read it, so two passes of the same size share memory and nothing is sized by a fixed record.
import { createTarget, deleteTarget, type Target } from './gl';

export class TargetPool {
  private readonly free = new Map<string, Target[]>();
  private readonly used = new Set<Target>();

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly float: boolean,
  ) {}

  /** A released target of this size if there is one, a new one otherwise. Its contents are undefined. */
  acquire(width: number, height: number): Target {
    const key = `${String(width)}x${String(height)}`;
    const target = this.free.get(key)?.pop() ?? createTarget(this.gl, width, height, this.float);
    this.used.add(target);
    return target;
  }

  release(target: Target): void {
    if (!this.used.delete(target)) throw new Error('release of a target that is not in use');
    const key = `${String(target.width)}x${String(target.height)}`;
    const list = this.free.get(key) ?? [];
    list.push(target);
    this.free.set(key, list);
  }

  /** Diagnostic API: how many targets are acquired and not released yet. */
  get inUse(): number {
    return this.used.size;
  }

  /**
   * Runs `body` and then releases every target it acquired and still holds, also when it throws, so a failing
   * pass or a scene that does not compile never leaks a target per frame. Targets acquired before stay in use.
   */
  scope<T>(body: () => T): T {
    const before = new Set(this.used);
    try {
      return body();
    } finally {
      for (const t of [...this.used]) if (!before.has(t)) this.release(t);
    }
  }

  /** Deletes every target, in use or not. The pool stays usable. */
  dispose(): void {
    for (const list of this.free.values()) for (const t of list) deleteTarget(this.gl, t);
    for (const t of this.used) deleteTarget(this.gl, t);
    this.free.clear();
    this.used.clear();
  }
}
