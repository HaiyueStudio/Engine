export interface ParticleDynamics2DOptions {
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
  /** Coherent angular variation sampled only at birth; amplitude is radians, phase is a time range. */
  readonly initialDirectionNoise?: Readonly<{ amplitude: number; frequency: number; phase: readonly [number, number]; seed: number }>;
  readonly turbulence?: Readonly<{ strength: readonly [number, number]; frequency: number; speed: number; seed: number }>;
  readonly flipbook?: Readonly<{ columns: number; rows: number; frames: number; fps: number; mode: 'loop' | 'lifetime' | 'random-frame'; randomStart?: boolean; blend?: boolean }>;
  /** Velocity stretch in local units, with a bounded maximum. */
  readonly trail?: Readonly<{ seconds: number; maxLength: number; axis?: 'x' | 'y' }>;
  /** Camera-facing 2.5D projection about the emitter origin. */
  readonly depth?: Readonly<{ range: readonly [number, number]; distance: number }>;
}

export function validateParticleDynamics(value: ParticleDynamics2DOptions | undefined): ParticleDynamics2DOptions | undefined {
  if (!value) return undefined;
  const fail = (field: string): never => { throw new RangeError('Particle dynamics: invalid ' + field); };
  if (value.version !== 1) fail('version');
  for (const key of ['rotation', 'angularVelocity', 'sizeOverLife', 'opacityOverLife', 'colorOverLife', 'colorMin', 'colorMax'] as const) if (value[key] !== undefined && !Array.isArray(value[key])) fail(key);
  if (value.alignToVelocity !== undefined && typeof value.alignToVelocity !== 'boolean') fail('alignToVelocity');
  const number = (n: number, min: number, max: number, field: string) => { if (!Number.isFinite(n) || n < min || n > max) fail(field); };
  const range = (v: readonly number[], field: string) => { if (!Array.isArray(v) || v.length !== 2 || !v.every(Number.isFinite) || v[0]! > v[1]!) fail(field); };
  if (value.aspectRatio !== undefined) number(value.aspectRatio, .001, 1000, 'aspectRatio');
  for (const [name, v] of [['rotation', value.rotation], ['angularVelocity', value.angularVelocity]] as const) if (v) {
    range(v, name);
    if (!v.every(n => Math.abs(n) <= 3.4028234663852886e38)) fail(name);
  }
  for (const [name, v, stride, max] of [['sizeOverLife', value.sizeOverLife, 2, 16], ['opacityOverLife', value.opacityOverLife, 2, 1], ['colorOverLife', value.colorOverLife, 5, 1]] as const) {
    if (v === undefined) continue;
    if (!Array.isArray(v)) fail(name);
    if (v.length < stride * 2 || v.length > stride * 32 || v.length % stride || v[0] !== 0 || v[v.length - stride] !== 1) fail(name);
    for (let i = 0; i < v.length; i += stride) {
      number(v[i]!, 0, 1, name); if (i && v[i]! <= v[i - stride]!) fail(name);
      for (let j = 1; j < stride; j++) number(v[i + j]!, 0, max, name);
    }
  }
  if (Boolean(value.colorMin) !== Boolean(value.colorMax)) fail('color range');
  for (const v of [value.colorMin, value.colorMax]) if (v && (!Array.isArray(v) || v.length !== 4)) fail('color range');
  if (value.colorMin && value.colorMax) for (let i = 0; i < 4; i++) {
    number(value.colorMin[i]!, 0, 1, 'colorMin'); number(value.colorMax[i]!, value.colorMin[i]!, 1, 'colorMax');
  }
  if (value.drag !== undefined) number(value.drag, 0, 100, 'drag');
  if (value.prewarm !== undefined) number(value.prewarm, 0, 20, 'prewarm');
  if (value.initialDirectionNoise) {
    const n = value.initialDirectionNoise;
    number(n.amplitude, -Math.PI * 2, Math.PI * 2, 'initialDirectionNoise amplitude'); number(n.frequency, 0, 100, 'initialDirectionNoise frequency');
    range(n.phase, 'initialDirectionNoise phase'); n.phase.forEach(v => number(v, -10000, 10000, 'initialDirectionNoise phase'));
    if (!Number.isSafeInteger(n.seed)) fail('initialDirectionNoise seed');
  }
  if (value.turbulence) {
    const t = value.turbulence; if (t.strength.length !== 2) fail('turbulence strength');
    t.strength.forEach(n => number(n, 0, 10000, 'turbulence strength')); number(t.frequency, .000001, 100, 'turbulence frequency'); number(t.speed, 0, 100, 'turbulence speed');
    if (!Number.isSafeInteger(t.seed)) fail('turbulence seed');
  }
  if (value.flipbook) {
    const f = value.flipbook;
    if (f.randomStart !== undefined && typeof f.randomStart !== 'boolean') fail('flipbook randomStart');
    if (f.blend !== undefined && typeof f.blend !== 'boolean') fail('flipbook blend');
    for (const n of [f.columns, f.rows, f.frames]) if (!Number.isInteger(n) || n < 1 || n > 4096) fail('flipbook dimensions');
    if (f.frames > f.columns * f.rows || !['loop', 'lifetime', 'random-frame'].includes(f.mode)) fail('flipbook frames'); number(f.fps, 0, 240, 'flipbook fps');
  }
  if (value.trail) { number(value.trail.seconds, 0, 10, 'trail seconds'); number(value.trail.maxLength, 0, 10000, 'trail maxLength'); if (value.trail.axis !== undefined && !['x', 'y'].includes(value.trail.axis)) fail('trail axis'); }
  if (value.depth) {
    range(value.depth.range, 'depth range'); number(value.depth.distance, .001, 1e7, 'depth distance');
    if (!value.depth.range.every(n => Math.abs(n) <= 3.4028234663852886e38) || Math.fround(value.depth.range[0]) <= -value.depth.distance + .001) fail('depth near plane');
  }
  return structuredClone(value);
}

export function sampleParticleCurve(keys: readonly number[] | undefined, age: number, fallback: number, stride = 2, channel = 1): number {
  if (!keys) return fallback;
  let i = 0; while (i + stride < keys.length && keys[i + stride]! < age) i += stride;
  if (i + stride >= keys.length) return keys[i + channel]!;
  const t = Math.max(0, Math.min(1, (age - keys[i]!) / (keys[i + stride]! - keys[i]!)));
  return keys[i + channel]! + (keys[i + stride + channel]! - keys[i + channel]!) * t;
}

/** Smooth seeded value noise. No random state is consumed during integration or seek. */
export function particleNoise(x: number, y: number, time: number, seed: number): number {
  const hash = (a: number, b: number, c: number) => {
    let n = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 1274126177) ^ seed;
    n = Math.imul(n ^ n >>> 13, 1274126177); return ((n ^ n >>> 16) >>> 0) / 0xffffffff * 2 - 1;
  };
  const a = Math.floor(x), b = Math.floor(y), c = Math.floor(time), smooth = (n: number) => n * n * (3 - 2 * n);
  const u = smooth(x - a), v = smooth(y - b), w = smooth(time - c), mix = (p: number, q: number, t: number) => p + (q - p) * t;
  const layer = (z: number) => mix(mix(hash(a, b, z), hash(a + 1, b, z), u), mix(hash(a, b + 1, z), hash(a + 1, b + 1, z), u), v);
  return mix(layer(c), layer(c + 1), w);
}
