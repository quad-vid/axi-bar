// GLSL source of every scene (GL backend). The engine core declares a scene in `scenes.ts` without any GL; the
// renderer looks its source up here by id. Typed `Record<SceneId, string>`, so TypeScript fails to compile when a
// scene is added to the registry without its shader.
import type { SceneId } from '../content/scenes';
import * as sh from './shaders';
import * as ss from './static-shatter-shaders';

export const SCENE_SHADERS: Record<SceneId, string> = {
  mech: sh.MECH,
  truss: sh.TRUSS,
  shards: sh.SHARDS,
  gauge: sh.GAUGE,
  streak: sh.STREAK,
  city: sh.CITY,
  crt: sh.CRT,
  blade: sh.BLADE,
  rain: sh.RAIN,
  whiteout: sh.WHITEOUT,
  circle: sh.CIRCLE,
  smoke: sh.SMOKE,
  title: sh.TITLE,
  black: sh.BLACK,
  endcard: sh.ENDCARD,
  bloom: sh.BLOOM,
  chess: sh.CHESS,
  static: ss.STATIC,
  shatter: ss.SHATTER,
};

/**
 * Throws an actionable error when a scene has no usable shader. The type already enforces a key per scene; this
 * catches an empty source and a map built at runtime. `shaders` is injectable for tests.
 */
export function validateSceneShaders(
  ids: readonly string[],
  shaders: Readonly<Record<string, string | undefined>> = SCENE_SHADERS,
): void {
  for (const id of ids) {
    const source = shaders[id];
    if (!source || source.trim() === '')
      throw new Error(
        `scene "${id}" has no shader: add its GLSL source to SCENE_SHADERS in scene-shaders.ts`,
      );
  }
}
