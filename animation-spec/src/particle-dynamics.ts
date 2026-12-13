import { EffectValidator } from './effect-validation';
export const HYA_PARTICLE_DYNAMICS_EXTENSION_ID = 'org.haiyue.particle-dynamics@1' as const;
export interface AnimationParticleDynamics {
  readonly version: 1;
  readonly rotation?: readonly [number, number];
  readonly angularVelocity?: readonly [number, number];
  readonly alignToVelocity?: boolean;
  readonly aspectRatio?: number;
  /** [normalized age, multiplier] pairs, beginning at 0 and ending at 1. */
  readonly sizeOverLife?: readonly number[];
  readonly opacityOverLife?: readonly number[];
  /** [normalized age, r, g, b, a] keys; factors applied to the birth colour. */
  readonly colorOverLife?: readonly number[];
  readonly colorMin?: readonly [number, number, number, number];
  readonly colorMax?: readonly [number, number, number, number];
  readonly drag?: number;
  readonly prewarm?: number;
  /** Angular variation at birth, separate from continuous acceleration. */
  readonly initialDirectionNoise?: Readonly<{ amplitude: number; frequency: number; phase: readonly [number, number]; seed: number }>;
  readonly turbulence?: Readonly<{ strength: readonly [number, number]; frequency: number; speed: number; seed: number }>;
  readonly flipbook?: Readonly<{ columns: number; rows: number; frames: number; fps: number; mode: 'loop' | 'lifetime' | 'random-frame'; randomStart?: boolean; blend?: boolean }>;
  /** Velocity stretch in local units, with a bounded maximum. */
  readonly trail?: Readonly<{ seconds: number; maxLength: number; axis?: 'x' | 'y' }>;
  /** Camera-facing 2.5D projection about the emitter origin. */
  readonly depth?: Readonly<{ range: readonly [number, number]; distance: number }>;
}

export function parseParticleDynamics(input: unknown, path = '$.dynamics'): AnimationParticleDynamics {
  const check = new EffectValidator(path);
  const value = check.record(input, ['version', 'rotation', 'angularVelocity', 'alignToVelocity', 'aspectRatio', 'sizeOverLife', 'opacityOverLife', 'colorOverLife', 'colorMin', 'colorMax', 'drag', 'prewarm', 'initialDirectionNoise', 'turbulence', 'flipbook', 'trail', 'depth']);
  const fail = (field: string): never => check.fail(field);
  const number = (v: unknown, min: number, max: number, field: string) => check.number(v, min, max, field);
  const range = (v: unknown, field: string) => { const a = check.vector(v, 2, -Infinity, Infinity, field); if (a[0]! > a[1]!) fail(field); return a; };
  if (value.version !== 1) fail('version');
  for (const key of ['rotation', 'angularVelocity']) if (value[key] !== undefined) {
    const bounds = range(value[key], key);
    if (!bounds.every(n => Math.abs(n) <= 3.4028234663852886e38)) fail(key);
  }
  if (value.alignToVelocity !== undefined && typeof value.alignToVelocity !== 'boolean') fail('alignToVelocity');
  for (const [key, min, max] of [['aspectRatio', .001, 1000], ['drag', 0, 100], ['prewarm', 0, 20]] as const) if (value[key] !== undefined) number(value[key], min, max, key);
  for (const [key, stride, max] of [['sizeOverLife', 2, 16], ['opacityOverLife', 2, 1], ['colorOverLife', 5, 1]] as const) {
    const raw = value[key]; if (raw === undefined) continue;
    if (!Array.isArray(raw) || raw.length < stride * 2 || raw.length > stride * 32 || raw.length % stride) fail(key);
    const keys = raw as unknown[];
    if (keys[0] !== 0 || keys[keys.length - stride] !== 1) fail(key);
    for (let i = 0; i < keys.length; i += stride) {
      const age = number(keys[i], 0, 1, key); if (i && age <= Number(keys[i - stride])) fail(key);
      for (let j = 1; j < stride; j++) number(keys[i + j], 0, max, key);
    }
  }
  if ((value.colorMin === undefined) !== (value.colorMax === undefined)) fail('color range');
  if (value.colorMin !== undefined) {
    const low = check.vector(value.colorMin, 4, 0, 1, 'colorMin'), high = check.vector(value.colorMax, 4, 0, 1, 'colorMax');
    if (low.some((n, i) => n > high[i]!)) fail('color range');
  }
  if (value.initialDirectionNoise !== undefined) {
    const n = check.record(value.initialDirectionNoise, ['amplitude', 'frequency', 'phase', 'seed'], 'initialDirectionNoise');
    number(n.amplitude, -Math.PI * 2, Math.PI * 2, 'initialDirectionNoise amplitude'); number(n.frequency, 0, 100, 'initialDirectionNoise frequency');
    const phase = check.vector(n.phase, 2, -10000, 10000, 'initialDirectionNoise phase'); if (phase[0]! > phase[1]!) fail('initialDirectionNoise phase');
    if (!Number.isSafeInteger(n.seed)) fail('initialDirectionNoise seed');
  }
  if (value.turbulence !== undefined) {
    const t = check.record(value.turbulence, ['strength', 'frequency', 'speed', 'seed'], 'turbulence');
    check.vector(t.strength, 2, 0, 10000, 'turbulence strength'); number(t.frequency, .000001, 100, 'turbulence frequency'); number(t.speed, 0, 100, 'turbulence speed');
    if (!Number.isSafeInteger(t.seed)) fail('turbulence seed');
  }
  if (value.flipbook !== undefined) {
    const f = check.record(value.flipbook, ['columns', 'rows', 'frames', 'fps', 'mode', 'randomStart', 'blend'], 'flipbook');
    for (const key of ['columns', 'rows', 'frames']) if (!Number.isInteger(number(f[key], 1, 4096, key))) fail(key);
    if (Number(f.frames) > Number(f.columns) * Number(f.rows) || !['loop', 'lifetime', 'random-frame'].includes(String(f.mode))) fail('flipbook frames');
    number(f.fps, 0, 240, 'flipbook fps'); if (f.randomStart !== undefined && typeof f.randomStart !== 'boolean') fail('flipbook randomStart');
    if (f.blend !== undefined && typeof f.blend !== 'boolean') fail('flipbook blend');
  }
  if (value.trail !== undefined) {
    const t = check.record(value.trail, ['seconds', 'maxLength', 'axis'], 'trail');
    number(t.seconds, 0, 10, 'trail seconds'); number(t.maxLength, 0, 10000, 'trail maxLength'); if (t.axis !== undefined && t.axis !== 'x' && t.axis !== 'y') fail('trail axis');
  }
  if (value.depth !== undefined) {
    const d = check.record(value.depth, ['range', 'distance'], 'depth'), depth = range(d.range, 'depth range');
    const distance = number(d.distance, .001, 1e7, 'depth distance');
    if (!depth.every(n => Math.abs(n) <= 3.4028234663852886e38) || Math.fround(depth[0]!) <= -distance + .001) fail('depth near plane');
  }
  return Object.freeze(structuredClone(value)) as unknown as AnimationParticleDynamics;
}
